import {
  setupTerminal,
  shouldOfferTerminalSetup,
} from '../commands/terminalSetup/terminalSetup.js'
import { env } from '../utils/env.js'
import { getProviderRegistry } from '../utils/model/providerRegistry.js'
import type { ThemeName } from '../utils/theme.js'

export function isOAuthStepEnabled(): boolean {
  return getProviderRegistry().getAllProviders().size === 0
}

export function shouldShowTerminalSetupStep(): boolean {
  return shouldOfferTerminalSetup()
}

export async function runTerminalSetup(theme: ThemeName): Promise<void> {
  // Errors already logged in setupTerminal, just swallow and proceed
  await setupTerminal(theme).catch(() => {})
}

export function getTerminalSetupHint(): string {
  return env.terminal === 'Apple_Terminal'
    ? 'Option+Enter for newlines and visual bell'
    : 'Shift+Enter for newlines'
}
