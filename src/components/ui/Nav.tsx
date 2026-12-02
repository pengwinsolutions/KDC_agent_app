import { Btn, Div, P } from '../primitives/index'
import React, { useContext } from 'react'
import { ChevronLeft, WifiOff } from '../primitives/icons'
import { FIELD_FLOW_ROUTES, useNav } from '../../navigation/navigation'
import { useRoute } from '@react-navigation/native'
import { useConnectivity } from '../../store/connectivity'
import { useHardwareBack } from '../../hooks/useHardwareBack'
import { DEVICE, DirectStickyHeader, InTabs } from './Screen'

/** The 38pt back button reaches the 44pt minimum touch target. */
const BACK_HIT_SLOP = 3

/**
 * iOS-style navigation bar. Pinned below the Dynamic Island, translucent on
 * scroll, with an optional large-title variant used on section roots.
 */
export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
  tone = 'light',
  border = true,
  transparent = false,
  backTo,
  embedded = false,
}: {
  title?: React.ReactNode
  subtitle?: React.ReactNode
  onBack?: () => void
  right?: React.ReactNode
  tone?: 'light' | 'dark'
  border?: boolean
  transparent?: boolean
  backTo?: string
  /** True when a parent already applies the sticky position and safe area. */
  embedded?: boolean
}) {
  const nav = useNav()
  const dark = tone === 'dark'
  const direct = useContext(DirectStickyHeader)
  const handleBack = onBack ?? (() => (backTo ? nav.backTo(backTo as any) : nav.back()))
  // A screen-specific back (e.g. a step back inside the screen, or back to Home) also runs on Android's back.
  useHardwareBack(onBack || backTo ? handleBack : null)
  // Mid-job screens keep working offline: the notice rides under the (sticky) header.
  const fieldFlow = FIELD_FLOW_ROUTES.includes(useRoute().name)
  return (
    <Div
      className={`${embedded ? '' : 'z-40'} ${
        transparent ? '' : dark ? 'bg-ink-900/85 ' : 'bg-white/88 '
      } ${border && !transparent ? (dark ? '' : 'border-b border-ink-100') : ''}`}
      style={embedded ? undefined : { marginTop: direct ? 0 : -DEVICE.safeTop, paddingTop: DEVICE.safeTop }}
    >
      <Div className="relative flex-row h-[50px] items-center px-2">
        <Btn
          onPress={handleBack}
          accessibilityLabel="Back"
          hitSlop={BACK_HIT_SLOP}
          className={`tap flex-col h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full ${
            transparent ? 'bg-white/88 shadow-tile ' : ''
          }`}
        >
          <ChevronLeft className={`h-[23px] w-[23px] ${dark ? 'text-white' : 'text-ink-800'}`} strokeWidth={2.4} />
        </Btn>
        <Div className="pointer-events-none absolute inset-x-[52px] text-center">
          {title && (
            <P className={`truncate text-title-sm ${dark ? 'text-white' : 'text-ink-900'}`}>{title}</P>
          )}
          {subtitle && (
            <P className={`truncate text-caption ${dark ? 'text-white/60' : 'text-ink-400'}`}>{subtitle}</P>
          )}
        </Div>
        <Div className="ml-auto flex-row shrink-0 items-center gap-1 pr-1">{right}</Div>
      </Div>
      {fieldFlow && <OfflineBanner />}
    </Div>
  )
}

/** The app doesn't queue: work is sent when the agent taps, so the banner says to wait, not that it's saved. */
export const OFFLINE_BANNER = 'No internet — you’ll keep your place here. Submit once you’re back online.'

/** Slim, persistent notice under a mid-job screen's header while offline: the screen stays usable. */
export function OfflineBanner() {
  const offline = useConnectivity((s) => s.offline)
  if (!offline) return null
  return (
    <Div testID="offline-banner" accessibilityRole="alert" className="flex-row items-center gap-2 bg-caution-50 px-4 py-2">
      <WifiOff className="h-[15px] w-[15px] text-caution-700" strokeWidth={2.4} />
      <P className="min-w-0 flex-1 text-caption font-semibold text-caution-700">{OFFLINE_BANNER}</P>
    </Div>
  )
}

/** Large-title header for section roots (Pharmacy, Diagnostics, Records...). */
export function LargeHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  onBack?: () => void
  right?: React.ReactNode
}) {
  const nav = useNav()
  useHardwareBack(onBack)
  return (
    <Div className="bg-white px-5 pb-4" style={{ marginTop: -DEVICE.safeTop, paddingTop: DEVICE.safeTop }}>
      <Div className="flex-row h-[50px] items-center justify-between">
        <Btn
          onPress={onBack ?? nav.back}
          accessibilityLabel="Back"
          hitSlop={BACK_HIT_SLOP}
          className="tap -ml-2 flex-col h-[38px] w-[38px] items-center justify-center rounded-full"
        >
          <ChevronLeft className="h-[23px] w-[23px] text-ink-800" strokeWidth={2.4} />
        </Btn>
        <Div className="flex-row items-center gap-1">{right}</Div>
      </Div>
      <P className="mt-1 text-title-lg text-ink-900">{title}</P>
      {subtitle && <P className="mt-1 text-body text-ink-500">{subtitle}</P>}
    </Div>
  )
}

/** Kept for the shared Screen component; the agent app has no tab bar. */
export { InTabs }

/** Horizontal scroller that bleeds to the screen edges — iOS carousel pattern. */
export function HScroll({
  children,
  className = '',
  gap = 12,
  padX = 20,
}: {
  children: React.ReactNode
  className?: string
  gap?: number
  padX?: number
}) {
  return (
    <Div
      className={` flex-row overflow-x-auto ${className}`}
      contentContainerStyle={{ gap, paddingLeft: padX, paddingRight: padX }}
    >
      {children}
    </Div>
  )
}


;(ScreenHeader as any).stickyHeader = true
