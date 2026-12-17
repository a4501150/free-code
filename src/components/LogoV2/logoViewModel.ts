import {
  getLogoDisplayData,
  getRecentActivitySync,
  getRecentReleaseNotesSync,
} from '../../utils/logoV2Utils.js'
import { getInitialSettings } from 'src/utils/settings/settings.js'
import { resolveThemeSetting } from 'src/utils/systemTheme.js'
import {
  isDebugMode,
  isDebugToStdErr,
  getDebugLogPath,
} from 'src/utils/debug.js'
import {
  getSteps,
  shouldShowProjectOnboarding,
  incrementProjectOnboardingSeenCount,
} from '../../projectOnboardingState.js'
import { checkForReleaseNotesSync } from '../../utils/releaseNotes.js'
import { isEnvTruthy } from 'src/utils/envUtils.js'
import { getEffortSuffix } from '../../utils/effort.js'
import { renderModelSetting } from '../../utils/model/model.js'
import { truncate } from '../../utils/format.js'

const LEFT_PANEL_MAX_WIDTH = 50

export type LogoViewModel = {
  activities: ReturnType<typeof getRecentActivitySync>
  changelog: string[]
  hasReleaseNotes: boolean
  showOnboarding: boolean
  onboardingSteps: ReturnType<typeof getSteps>
  isCondensed: boolean
  version: string
  cwd: string
  billingType: string
  agentName: string | undefined
  modelDisplayName: string
  userTheme: ReturnType<typeof resolveThemeSetting>
  debug: { logTarget: string } | null
  tmux: { session: string; detachHint: string } | null
}

export function pickCompanyAnnouncement(): string | undefined {
  const announcements = getInitialSettings().companyAnnouncements
  if (!announcements || announcements.length === 0) return undefined
  return announcements[Math.floor(Math.random() * announcements.length)]
}

export function markProjectOnboardingSeen(): void {
  incrementProjectOnboardingSeenCount()
}

export function shouldForceFullLogo(): boolean {
  return isEnvTruthy(process.env.CLAUDE_CODE_FORCE_FULL_LOGO)
}

export function buildLogoViewModel({
  model,
  agent,
}: {
  model: string
  agent: string | undefined
}): LogoViewModel {
  const activities = getRecentActivitySync()
  const showOnboarding = shouldShowProjectOnboarding()

  let changelog: string[]
  try {
    changelog = getRecentReleaseNotesSync(3)
  } catch {
    changelog = []
  }

  const { hasReleaseNotes } = checkForReleaseNotesSync(undefined)

  const isCondensed =
    !hasReleaseNotes && !showOnboarding && !shouldForceFullLogo()

  const fullModelDisplayName = renderModelSetting(model)
  const {
    version,
    cwd,
    billingType,
    agentName: agentNameFromSettings,
  } = getLogoDisplayData()
  // Prefer AppState.agent (set from --agent CLI flag) over settings
  const agentName = agent ?? agentNameFromSettings
  // -20 to account for the max length of subscription name " · Claude Enterprise".
  const effortSuffix = getEffortSuffix(model)
  const modelDisplayName = truncate(
    fullModelDisplayName + effortSuffix,
    LEFT_PANEL_MAX_WIDTH - 20,
  )

  const userTheme = resolveThemeSetting(getInitialSettings().theme ?? 'dark')

  const debug = isDebugMode()
    ? { logTarget: isDebugToStdErr() ? 'stderr' : getDebugLogPath() }
    : null

  const tmuxSession = process.env.CLAUDE_CODE_TMUX_SESSION
  const tmux = tmuxSession
    ? {
        session: tmuxSession,
        detachHint: process.env.CLAUDE_CODE_TMUX_PREFIX_CONFLICTS
          ? `Detach: ${process.env.CLAUDE_CODE_TMUX_PREFIX} ${process.env.CLAUDE_CODE_TMUX_PREFIX} d (press prefix twice - Claude uses ${process.env.CLAUDE_CODE_TMUX_PREFIX})`
          : `Detach: ${process.env.CLAUDE_CODE_TMUX_PREFIX} d`,
      }
    : null

  return {
    activities,
    changelog,
    hasReleaseNotes,
    showOnboarding,
    onboardingSteps: showOnboarding ? getSteps() : [],
    isCondensed,
    version,
    cwd,
    billingType,
    agentName,
    modelDisplayName,
    userTheme,
    debug,
    tmux,
  }
}
