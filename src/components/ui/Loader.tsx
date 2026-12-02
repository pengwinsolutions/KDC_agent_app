/** The KDC+ loading indicator: one premium spinner for buttons, sections and whole pages. */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import LoaderKitView from 'react-native-loader-kit';
import { P } from '../primitives/index';
import { colors } from '../primitives/tokens';

export type LoaderSize = 'sm' | 'md' | 'lg';

/** sm: inside buttons and inline rows · md: a section · lg: a whole page waiting for its first data. */
const SIZES: Record<LoaderSize, { width: number; height: number }> = {
  sm: { width: 28, height: 18 },
  md: { width: 46, height: 30 },
  lg: { width: 64, height: 42 },
};

export function Loader({
  size = 'md',
  color = colors['brand-600'],
  label,
  accessibilityLabel = 'Loading',
}: {
  size?: LoaderSize;
  /** Brand blue by default; white on filled buttons. */
  color?: string;
  /** Shown under the indicator (md and lg). */
  label?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label ?? accessibilityLabel} style={styles.center}>
      <LoaderKitView name="BallPulseSync" color={color} style={SIZES[size]} />
      {label && size !== 'sm' ? <P className={`${size === 'lg' ? 'mt-5 text-body' : 'mt-3 text-body-sm'} font-medium text-ink-500`}>{label}</P> : null}
    </View>
  );
}

/** A screen's body while it waits for its first data: the loader centred in the space below the header. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <View style={styles.page}>
      <Loader size="lg" label={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center' },
  page: { flex: 1, minHeight: 360, alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
});
