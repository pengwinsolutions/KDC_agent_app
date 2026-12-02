import { useCallback, useMemo } from 'react';
import { Platform, Settings } from 'react-native';
import {
  CommonActions,
  StackActions,
  createNavigationContainerRef,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import type { RouteName, RouteParams } from './routes';
import { create } from 'zustand';
import { useSession } from '../store/session';

/** Kept for the shared header components; the agent app has no tab bar. */
export type TabId = 'home';

export interface NavState {
  current: string;
  from?: string;
  navigate: <R extends RouteName>(id: R, opts?: { params?: RouteParams[R]; replace?: boolean; from?: string }) => void;
  back: () => void;
  /** Back to `id` if it's in the stack (popping what's above it), else starts over from it. */
  backTo: (id: RouteName) => void;
  resetTo: <R extends RouteName>(id: R, params?: RouteParams[R]) => void;
}

export const navigationRef = createNavigationContainerRef<any>();

/** The screen on top, kept by the navigator (app-wide UI such as the offline cover follows it). */
export const useActiveRoute = create<{ name: string | null }>(() => ({ name: null }));
export function syncActiveRoute() {
  useActiveRoute.setState({ name: navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name ?? null) : null });
}

/**
 * Mid-job screens (scanning tubes, the collection code, recording a payment, a delivery): offline
 * they keep the agent's place with a banner instead of the full-screen cover.
 */
export const FIELD_FLOW_ROUTES: readonly string[] = ['test-details', 'sample', 'collect-payment', 'delivery-details'];

/** Development only: the screen named by `simctl launch ... -kdcScreen <id>`, for QA. */
export function devLaunchScreen(): string | undefined {
  if (!__DEV__ || Platform.OS !== 'ios') return undefined;
  try {
    return Settings.get('kdcScreen');
  } catch {
    return undefined;
  }
}

/** Set when a dev deep link opened the current screen. */
export const devLink = { active: false };
export const isDevLaunch = () => devLink.active || devLaunchScreen() !== undefined;

export function resetAction(id: string, params?: object) {
  return CommonActions.reset({ index: 0, routes: [{ name: id, params }] });
}

/** Navigates from outside a screen (push taps, session expiry). */
export function resetRoot(id: RouteName, params?: object) {
  if (navigationRef.isReady()) navigationRef.dispatch(resetAction(id, params));
}

export function useNav(): NavState {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();

  const navigate = useCallback<NavState['navigate']>(
    (id, opts) => {
      const params = { ...(opts?.params as object), from: opts?.from ?? route.name };
      if (opts?.replace) navigation.dispatch(StackActions.replace(id, params));
      else navigation.dispatch(StackActions.push(id, params));
    },
    [navigation, route.name],
  );

  const back = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    // Nothing underneath (opened by a reset or a push): a signed-in agent lands on Home.
    else if (useSession.getState().token && route.name !== 'home') navigation.dispatch(resetAction('home'));
  }, [navigation, route.name]);

  const backTo = useCallback<NavState['backTo']>(
    (id) => {
      // A push here would stack a second Home on top, and back from it would return to this screen.
      const inStack = (navigation.getState()?.routes ?? []).some((r: { name: string }) => r.name === id);
      navigation.dispatch(inStack ? StackActions.popTo(id) : resetAction(id));
    },
    [navigation],
  );

  const resetTo = useCallback<NavState['resetTo']>(
    (id, params) => navigation.dispatch(resetAction(id, params as object)),
    [navigation],
  );

  return useMemo(
    () => ({ current: route.name, from: route.params?.from, navigate, back, backTo, resetTo }),
    [route.name, route.params?.from, navigate, back, backTo, resetTo],
  );
}

/** The current screen's parameters. */
export function useParams<R extends RouteName>(): RouteParams[R] {
  return (useRoute<any>().params ?? {}) as RouteParams[R];
}
