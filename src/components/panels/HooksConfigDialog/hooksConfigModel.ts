import type { HookEvent } from 'src/structuredProtocol/index.js'
import type { IndividualHookConfig } from '../../../utils/hooks/hooksSettings.js'
import { getSettings_DEPRECATED } from '../../../utils/settings/settings.js'

export function areAllHooksDisabled(): boolean {
  return getSettings_DEPRECATED()?.disableAllHooks === true
}

export function countHooksByEvent(
  hooksByEventAndMatcher: Record<
    HookEvent,
    Record<string, IndividualHookConfig[]>
  >,
): {
  hooksByEvent: Partial<Record<HookEvent, number>>
  totalHooksCount: number
} {
  const byEvent: Partial<Record<HookEvent, number>> = {}
  let total = 0
  for (const [event, matchers] of Object.entries(hooksByEventAndMatcher)) {
    const eventCount = Object.values(matchers).reduce(
      (sum, hooks) => sum + hooks.length,
      0,
    )
    byEvent[event as HookEvent] = eventCount
    total += eventCount
  }
  return { hooksByEvent: byEvent, totalHooksCount: total }
}
