import { createContext, useContext, useEffect, useRef } from 'react'
import { BackHandler } from 'react-native'
import * as Navigation from '@react-navigation/native'

/* Outside a navigator (tests, previews) the hook still works: every press counts as focused. */
const NoNavigation = createContext<{ isFocused?: () => boolean } | undefined>(undefined)

/**
 * Android hardware/gesture back for an overlay on a screen (a dialog, a sheet, a call): while
 * `handler` is set and the screen is focused, back runs it instead of leaving the screen.
 * Returning `false` from the handler lets back carry on as usual. Pass `null` to switch it off.
 */
export function useHardwareBack(handler: (() => boolean | void) | null | undefined) {
  const navigation = useContext((Navigation.NavigationContext as typeof NoNavigation | undefined) ?? NoNavigation)
  const latest = useRef(handler)
  latest.current = handler
  const enabled = Boolean(handler)
  useEffect(() => {
    if (!enabled) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const run = latest.current
      if (!run || navigation?.isFocused?.() === false) return false
      return run() !== false
    })
    return () => sub.remove()
  }, [enabled, navigation])
}
