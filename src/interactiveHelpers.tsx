import React from 'react'

import {
  gracefulShutdown,
  gracefulShutdownSync,
} from 'src/utils/gracefulShutdown.js'
import {
  type ChannelEntry,
  getAllowedChannels,
  setAllowedChannels,
  setHasDevChannels,
  setSessionTrustAccepted,
  setStatsStore,
} from './bootstrap/state.js'
import type { Command } from './commands.js'
import { createStatsStore, type StatsStore } from './context/stats.js'
import { getSystemContext } from './context.js'
import { isSynchronizedOutputSupported } from './ink/terminal.js'
import type { RenderOptions, Root, TextProps } from './ink.js'
import { AlternateScreen } from './ink/components/AlternateScreen.js'
import { KeybindingSetup } from './keybindings/KeybindingProviderSetup.js'
import { startDeferredPrefetches } from './main.js'
import { handleMcpjsonServerApprovals } from './services/mcpServerApproval.js'
import { AppStateProvider } from './state/AppState.js'
import { onChangeAppState } from './state/onChangeAppState.js'
import {
  getExternalAgentMdIncludes,
  getMemoryFiles,
  shouldShowAgentMdExternalIncludesWarning,
} from './utils/agentMd.js'
import { checkHasTrustDialogAccepted } from './utils/config.js'
import { type FpsMetrics, FpsTracker } from './utils/fpsTracker.js'
import { applyConfigEnvironmentVariables } from './utils/managedEnv.js'
import type { PermissionMode } from './utils/permissions/PermissionMode.js'
import { getBaseRenderOptions } from './utils/renderOptions.js'
import { getSettingsWithAllErrors } from './utils/settings/allErrors.js'
import {
  getInitialSettings,
  hasSkipDangerousModePermissionPrompt,
  updateSettingsForSource,
} from './utils/settings/settings.js'
import { freecodeSettingsFileExists } from './utils/settings/freecodeSettings.js'
import { Text } from './ink.js'
import { Onboarding } from './components/Onboarding.js'
import { TrustDialog } from './components/TrustDialog/TrustDialog.js'
import { AgentMdExternalIncludesDialog } from './components/AgentMdExternalIncludesDialog.js'
import { BypassPermissionsModeDialog } from './components/BypassPermissionsModeDialog.js'
import { DevChannelsDialog } from './components/DevChannelsDialog.js'
import { getClaudeAIOAuthTokens } from './utils/auth.js'

export function completeOnboarding(): void {
  if (!freecodeSettingsFileExists()) {
    updateSettingsForSource('userSettings', {})
  }
}
export function showDialog<T = void>(
  root: Root,
  renderer: (done: (result: T) => void) => React.ReactNode,
): Promise<T> {
  return new Promise<T>(resolve => {
    const done = (result: T): void => void resolve(result)
    // Alt-screen is the app's only TUI render mode — setup dialogs mount
    // inside the same <AlternateScreen> provider the REPL uses, so no
    // dialog ever renders as a main-screen TUI. (Sequential dialogs pay
    // an EXIT+ENTER pair at the swap; React runs the outgoing cleanup
    // before the incoming insertion effect, so ordering stays correct.)
    root.render(<AlternateScreen>{renderer(done)}</AlternateScreen>)
  })
}

/**
 * Render an error message through Ink, then unmount and exit.
 * Use this for fatal errors after the Ink root has been created —
 * console.error is swallowed by Ink's patchConsole, so we render
 * through the React tree instead.
 */
export async function exitWithError(
  root: Root,
  message: string,
  beforeExit?: () => Promise<void>,
): Promise<never> {
  return exitWithMessage(root, message, { color: 'error', beforeExit })
}

/**
 * Render a message through Ink, then unmount and exit.
 * Use this for messages after the Ink root has been created —
 * console output is swallowed by Ink's patchConsole, so we render
 * through the React tree instead.
 */
export async function exitWithMessage(
  root: Root,
  message: string,
  options?: {
    color?: TextProps['color']
    exitCode?: number
    beforeExit?: () => Promise<void>
  },
): Promise<never> {
  const color = options?.color
  const exitCode = options?.exitCode ?? 1
  // Deliberately NOT wrapped in <AlternateScreen>: this is the one-shot
  // main-screen exception to the alt-only rule. The message must survive
  // unmount + process exit in the user's scrollback; rendering it in the
  // alt buffer would destroy it on exit. The engine keeps its pre-entry
  // main-screen diff path exactly for renders like this one.
  root.render(
    color ? <Text color={color}>{message}</Text> : <Text>{message}</Text>,
  )
  root.unmount()
  await options?.beforeExit?.()
  // eslint-disable-next-line custom-rules/no-process-exit -- exit after Ink unmount
  process.exit(exitCode)
}

export function showSetupDialog<T = void>(
  root: Root,
  renderer: (done: (result: T) => void) => React.ReactNode,
  options?: { onChangeAppState?: typeof onChangeAppState },
): Promise<T> {
  return showDialog<T>(root, done => (
    <AppStateProvider onChangeAppState={options?.onChangeAppState}>
      <KeybindingSetup>{renderer(done)}</KeybindingSetup>
    </AppStateProvider>
  ))
}

export async function renderAndRun(
  root: Root,
  element: React.ReactNode,
): Promise<void> {
  root.render(element)
  startDeferredPrefetches()
  await root.waitUntilExit()
  await gracefulShutdown(0)
}

export async function showSetupScreens(
  root: Root,
  permissionMode: PermissionMode,
  allowDangerouslySkipPermissions: boolean,
  commands?: Command[],
  devChannels?: ChannelEntry[],
  dangerouslySkipPermissions = false,
): Promise<boolean> {
  if (process.env.IS_DEMO) {
    // Skip onboarding in demo mode
    return false
  }

  const settings = getInitialSettings()
  const hasTheme = Boolean(settings.theme ?? 'dark')
  let onboardingShown = false
  if (
    !hasTheme ||
    !freecodeSettingsFileExists() // always show onboarding at least once
  ) {
    onboardingShown = true
    await showSetupDialog(
      root,
      done => (
        <Onboarding
          onDone={() => {
            completeOnboarding()
            void done()
          }}
        />
      ),
      { onChangeAppState },
    )
  }

  // Always show the trust dialog in interactive sessions, regardless of permission mode.
  // The trust dialog is the workspace trust boundary — it warns about untrusted repos
  // and checks AGENTS.md external includes. --dangerously-skip-permissions is the
  // explicit automation opt-in that skips these dialogs.
  // Note: non-interactive sessions (CI/CD with -p) never reach showSetupScreens at all.
  if (dangerouslySkipPermissions) {
    setSessionTrustAccepted(true)
    void getSystemContext()
  } else {
    // Fast-path: skip TrustDialog import+render when CWD is already trusted.
    // If it returns true, the TrustDialog would auto-resolve regardless of
    // security features, so we can skip the dynamic import and render cycle.
    if (!checkHasTrustDialogAccepted()) {
      await showSetupDialog(root, done => (
        <TrustDialog commands={commands} onDone={done} />
      ))
    }

    setSessionTrustAccepted(true)

    // Now that trust is established, prefetch system context if it wasn't already
    void getSystemContext()

    const { errors: allErrors } = getSettingsWithAllErrors()
    if (allErrors.length === 0) {
      await handleMcpjsonServerApprovals(root)
    }

    if (await shouldShowAgentMdExternalIncludesWarning()) {
      const externalIncludes = getExternalAgentMdIncludes(
        await getMemoryFiles(true),
      )
      await showSetupDialog(root, done => (
        <AgentMdExternalIncludesDialog
          onDone={done}
          isStandaloneDialog
          externalIncludes={externalIncludes}
        />
      ))
    }
  }

  // Apply full environment variables after trust dialog is accepted OR in bypass mode
  // In bypass mode (CI/CD, automation), we trust the environment so apply all variables
  // In normal mode, this happens after the trust dialog is accepted
  // This includes potentially dangerous environment variables from untrusted sources
  applyConfigEnvironmentVariables()

  if (
    !dangerouslySkipPermissions &&
    (permissionMode === 'bypassPermissions' ||
      allowDangerouslySkipPermissions) &&
    !hasSkipDangerousModePermissionPrompt()
  ) {
    await showSetupDialog(root, done => (
      <BypassPermissionsModeDialog onAccept={done} />
    ))
  }

  // --dangerously-load-development-channels confirmation. On accept, append
  // dev channels to any --channels list already set in main.tsx. Org policy
  // is NOT bypassed — gateChannelServer() still runs; this flag only exists
  // to sidestep the --channels approved-server allowlist.
  // gateChannelServer and ChannelsNotice read tengu_harbor after this
  // function returns. A cold disk cache (fresh install, or first run after
  // the flag was added server-side) defaults to false and silently drops
  // channel notifications for the whole session.
  // checkGate_CACHED_OR_BLOCKING returns immediately if disk already says
  // true; only blocks on a cold/stale-false cache (awaits the same memoized
  // gate check promise fired earlier).

  if (devChannels && devChannels.length > 0) {
    // Skip the dialog when channels are blocked (no OAuth) — accepting then
    // immediately seeing "not available" in ChannelsNotice is worse than no
    // dialog. Append entries anyway so ChannelsNotice renders the blocked
    // branch with the dev entries named. dev:true here is for the flag label
    // in ChannelsNotice (hasNonDev check); the allowlist bypass it also
    // grants is moot since the gate blocks upstream.
    if (!getClaudeAIOAuthTokens()?.accessToken) {
      setAllowedChannels([
        ...getAllowedChannels(),
        ...devChannels.map(c => ({ ...c, dev: true })),
      ])
      setHasDevChannels(true)
    } else {
      await showSetupDialog(root, done => (
        <DevChannelsDialog
          channels={devChannels}
          onAccept={() => {
            // Mark dev entries per-entry so the allowlist bypass doesn't leak
            // to --channels entries when both flags are passed.
            setAllowedChannels([
              ...getAllowedChannels(),
              ...devChannels.map(c => ({ ...c, dev: true })),
            ])
            setHasDevChannels(true)
            void done()
          }}
        />
      ))
    }
  }

  return onboardingShown
}

export function getRenderContext(exitOnCtrlC: boolean): {
  renderOptions: RenderOptions
  getFpsMetrics: () => FpsMetrics | undefined
  stats: StatsStore
} {
  let lastFlickerTime = 0
  const baseOptions = getBaseRenderOptions(exitOnCtrlC)

  const fpsTracker = new FpsTracker()
  const stats = createStatsStore()
  setStatsStore(stats)

  return {
    getFpsMetrics: () => fpsTracker.getMetrics(),
    stats,
    renderOptions: {
      ...baseOptions,
      onFrame: event => {
        fpsTracker.record(event.durationMs)
        stats.observe('frame_duration_ms', event.durationMs)
        // Skip flicker reporting for terminals with synchronized output —
        // DEC 2026 buffers between BSU/ESU so clear+redraw is atomic.
        if (isSynchronizedOutputSupported()) {
          return
        }
        for (const flicker of event.flickers) {
          if (flicker.reason === 'resize') {
            continue
          }
          const now = Date.now()
          lastFlickerTime = now
        }
      },
    },
  }
}
