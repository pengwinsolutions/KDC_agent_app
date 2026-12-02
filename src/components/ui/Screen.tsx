import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StatusBar, TextInput, View } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { colorValue, Div, fieldFocusListeners, flatten, parseClasses } from '../primitives';

/**
 * Safe areas come from the device the app is running on. The blueprint's
 * iPhone 16 Pro values are only the fallback before metrics are known.
 */
/**
 * Android: the space kept clear even when the system bars are hidden (tablet desktop windows,
 * immersive mode report a zero inset). A hidden status bar comes back over the top of the app,
 * so the top keeps the status bar's height; the bottom keeps a little breathing room.
 */
export function safeTopOf(inset: number): number {
  const top = Platform.OS === 'android' ? Math.max(inset, StatusBar.currentHeight || 24) : inset;
  // Tablets: a little more room above the first line, which otherwise sits tight under the bar.
  return isTablet() ? top + 12 : top;
}

/** A tablet-sized window (the shorter side at least 600 dp): headers and key figures are drawn larger. */
export function isTablet(): boolean {
  const { width, height } = Dimensions.get('window');
  return Math.min(width, height) >= 600;
}
export function safeBottomOf(inset: number): number {
  return Platform.OS === 'android' ? Math.max(inset, 12) : inset;
}

export const DEVICE = {
  width: 402,
  height: 874,
  radius: 55,
  safeTop: safeTopOf(initialWindowMetrics?.insets.top ?? 59),
  safeBottom: safeBottomOf(initialWindowMetrics?.insets.bottom ?? 34),
};

/**
 * Bottom padding for tab bars. The iPhone home indicator is see-through, so
 * the bar may overlap it by 10 pt; Android navigation bars and tablet taskbars
 * are solid, so the whole inset is kept clear.
 */
export function tabBarInset() {
  return Platform.OS === 'ios' ? Math.max(DEVICE.safeBottom - 10, 8) : DEVICE.safeBottom + 8;
}

/** Bottom padding for sticky footer bars, with the same rule as tab bars. */
export function footerInset() {
  return Platform.OS === 'ios' ? Math.max(DEVICE.safeBottom, 14) : DEVICE.safeBottom + 14;
}

/** Extra bottom space needed only where the system bar is solid (Android). */
export function solidBarInset() {
  return Platform.OS === 'android' ? DEVICE.safeBottom : 0;
}

/** True inside the tab navigator, where a tab bar sits over the bottom of each screen. */
export const InTabs = createContext(false);

/**
 * Screen paddings are sized for the iPhone, whose home indicator is
 * see-through. Android bars are solid and its footers and tab bars taller, so
 * the end of the scroll gets the difference back.
 */
function androidTail(padBottom: boolean, hasFooter: boolean, inTabs: boolean, scrolls: boolean) {
  if (Platform.OS !== 'android') return 0;
  if (hasFooter) return Math.max(0, footerInset() - 34);
  if (inTabs) return Math.max(0, tabBarInset() - 24);
  if (padBottom) return 16;
  /* A page that scrolls must be able to bring its end above the bar; one that
     fits keeps its full height, which its own bottom-anchored layout relies on. */
  return scrolls ? DEVICE.safeBottom : 0;
}

/** True for a header the scroller pins directly; it needn't undo the top inset. */
export const DirectStickyHeader = createContext(false);

function classOf(node: any): string {
  return typeof node?.props?.className === 'string' ? node.props.className : '';
}

/** On the web these sit outside the scroller because nothing positions them inside it. */
function isOverlay(node: any) {
  if (node?.type?.overlay) return true;
  return parseClasses(classOf(node)).layout.split(' ').includes('absolute');
}

function isSticky(node: any) {
  return Boolean(node?.type?.stickyHeader) || parseClasses(classOf(node)).sticky;
}

/**
 * Standard screen scaffold: fills the viewport, scrolls its body, reserves the
 * safe areas, and keeps fields above the keyboard.
 */
export function Screen({
  children,
  background = 'bg-canvas',
  padTop = true,
  padBottom = true,
  className = '',
  scrollRef,
  topScrim,
  statusBackdrop,
  onRefresh,
  refreshing = false,
  onEndReached,
}: {
  children: React.ReactNode;
  background?: string;
  padTop?: boolean;
  padBottom?: boolean;
  className?: string;
  scrollRef?: React.Ref<any>;
  /** false: nothing is drawn behind the status bar (full-bleed media such as a call). */
  topScrim?: boolean;
  /**
   * The colour (a bg-… class) behind the status bar once the page scrolls, for screens whose own
   * header runs under the status bar (padTop={false}), e.g. a dark or brand header. Defaults to
   * the screen background.
   */
  statusBackdrop?: string;
  /** Pull-to-refresh on the screen's scroller. */
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Called when the scroll nears the end (infinite lists). */
  onEndReached?: () => void;
}) {
  const nodes = flatten(children);
  const firstBody = nodes.findIndex((n) => !isOverlay(n));
  const behind = nodes.filter((n, i) => isOverlay(n) && i < firstBody);
  const front = nodes.filter((n, i) => isOverlay(n) && i >= firstBody);
  const body = nodes.filter((n) => !isOverlay(n));
  const stickyHeaderIndices = body.flatMap((n, i) => (isSticky(n) ? [i] : []));
  const inTabs = useContext(InTabs);
  const size = useRef({ view: 0, content: 0 });
  const scroller = useRef<any>(null);
  const scrollY = useRef(0);
  /* Android doesn't reliably scroll a focused field above the keyboard: do it here. Only the
     screen that contains the field can measure it (measureLayout fails for other screens). */
  useEffect(() => {
    const reveal = () => {
      const input: any = TextInput.State.currentlyFocusedInput?.();
      const sv = scroller.current;
      const inner = sv?.getInnerViewRef?.();
      if (!input || !inner) return;
      sv.measureInWindow((_sx: number, sy: number, _sw: number, sh: number) => {
        input.measureLayout(
          inner,
          (_x: number, y: number, _w: number, h: number) => {
            // What's visible of the scroller: down to the keyboard's top edge when it's open.
            const keyboard = Keyboard.metrics();
            const bottom = keyboard ? Math.min(sy + sh, keyboard.screenY) : sy + sh;
            const view = bottom - sy;
            const top = scrollY.current;
            const margin = 24;
            if (view <= 0) return;
            if (y + h + margin > top + view) sv.scrollTo({ y: y + h + margin - view, animated: true });
            else if (y - margin < top) sv.scrollTo({ y: Math.max(0, y - margin), animated: true });
          },
          () => undefined,
        );
      });
    };
    fieldFocusListeners.add(reveal);
    // Once when the keyboard opens, and again after the screen has made room for it.
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      setTimeout(reveal, 120);
      setTimeout(reveal, 450);
    });
    return () => {
      fieldFocusListeners.delete(reveal);
      shown.remove();
    };
  }, []);
  const [scrolls, setScrolls] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const measure = () => {
    const { view, content } = size.current;
    if (view && content) setScrolls(content - tailRef.current > view + 1);
  };
  const tail = androidTail(padBottom, front.some((n: any) => n?.type?.footerBar), inTabs, scrolls);
  const tailRef = useRef(tail);
  tailRef.current = tail;
  /* The status bar is see-through (edge to edge), so the screen paints a solid strip behind it:
     content scrolling up must never run under the clock and icons. Screens with padding on top
     keep the strip all the time (it matches the page, so it's invisible until something scrolls
     under it); screens whose header runs under the status bar show it once they scroll, in the
     header's colour. A header pinned from the top paints its own. */
  const backdropClass = (padTop ? background : statusBackdrop ?? background).replace(/^bg-/, '');
  const backdropColor = colorValue(backdropClass) ?? '#EBF0F6';
  const scrim = topScrim !== false && !isSticky(body[0]) && (padTop || scrolled);
  const hairline = padTop && scrolled;

  /* A header pinned from the top paints its own safe area, so the scroller
     must not add one above it. */
  const topSticky = isSticky(body[0]);
  return (
    <Div className={`absolute inset-0 flex-col ${background} ${className}`}>
      {behind}
      <KeyboardAvoidingView className="flex-1" behavior="padding">
        <ScrollView
          ref={(r: any) => {
            scroller.current = r;
            if (typeof scrollRef === 'function') scrollRef(r);
            else if (scrollRef) (scrollRef as React.MutableRefObject<any>).current = r;
          }}
          className="flex-1"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          stickyHeaderIndices={stickyHeaderIndices}
          scrollEventThrottle={32}
          refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#0068C8" colors={['#0068C8']} progressViewOffset={DEVICE.safeTop} /> : undefined}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            scrollY.current = contentOffset.y;
            const y = contentOffset.y > 2;
            if (y !== scrolled) setScrolled(y);
            if (onEndReached && contentOffset.y + layoutMeasurement.height >= contentSize.height - 240) onEndReached();
          }}
          onLayout={(e) => { size.current.view = e.nativeEvent.layout.height; measure(); }}
          onContentSizeChange={(_, h) => { size.current.content = h; measure(); }}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: padTop && !topSticky ? DEVICE.safeTop : 0,
            paddingBottom: (padBottom ? DEVICE.safeBottom : 0) + tail,
          }}
        >
          {/* React Native copies a sticky child's style onto its own wrapper, so the
              child's web offsets are kept one level down. */}
          {body.map((n, i) =>
            isSticky(n) ? (
              <View key={i}>
                <DirectStickyHeader.Provider value={true}>{n}</DirectStickyHeader.Provider>
              </View>
            ) : (
              n
            ),
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {scrim && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute', top: 0, left: 0, right: 0, height: DEVICE.safeTop, zIndex: 45,
            backgroundColor: backdropColor,
            borderBottomWidth: hairline ? 1 : 0,
            borderBottomColor: 'rgba(11,31,51,0.07)',
          }}
        />
      )}
      {front}
    </Div>
  );
}
