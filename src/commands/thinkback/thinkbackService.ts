import { execa } from 'execa'
import { readFile } from 'fs/promises'
import { join } from 'path'
import instances from '../../ink/instances.js'
import { enablePluginOp } from '../../services/plugins/pluginOperations.js'
import { logForDebugging } from '../../utils/debug.js'
import { isENOENT, toError } from '../../utils/errors.js'
import { execFileNoThrow } from '../../utils/execFileNoThrow.js'
import { pathExists } from '../../utils/file.js'
import { logError } from '../../utils/log.js'
import { getPlatform } from '../../utils/platform.js'
import { clearAllCaches } from '../../utils/plugins/cacheUtils.js'
import { isPluginInstalled } from '../../utils/plugins/installedPluginsManager.js'
import {
  addMarketplaceSource,
  clearMarketplacesCache,
  loadKnownMarketplacesConfig,
  refreshMarketplace,
} from '../../utils/plugins/marketplaceManager.js'
import { OFFICIAL_MARKETPLACE_NAME } from '../../utils/plugins/officialMarketplace.js'
import { loadAllPlugins } from '../../utils/plugins/pluginLoader.js'
import { installSelectedPlugins } from '../../utils/plugins/pluginStartupCheck.js'

const OFFICIAL_MARKETPLACE_REPO = 'anthropics/claude-plugins-official'

export function getMarketplaceName(): string {
  return OFFICIAL_MARKETPLACE_NAME
}

export function getMarketplaceRepo(): string {
  return OFFICIAL_MARKETPLACE_REPO
}

export function getPluginId(): string {
  return `thinkback@${getMarketplaceName()}`
}

const SKILL_NAME = 'thinkback'

export async function getThinkbackSkillDir(): Promise<string | null> {
  const { enabled } = await loadAllPlugins()
  const thinkbackPlugin = enabled.find(
    p =>
      p.name === 'thinkback' || (p.source && p.source.includes(getPluginId())),
  )

  if (!thinkbackPlugin) {
    return null
  }

  const skillDir = join(thinkbackPlugin.path, 'skills', SKILL_NAME)
  if (await pathExists(skillDir)) {
    return skillDir
  }

  return null
}

export async function playAnimation(skillDir: string): Promise<{
  success: boolean
  message: string
}> {
  const dataPath = join(skillDir, 'year_in_review.js')
  const playerPath = join(skillDir, 'player.js')

  // Both files are prerequisites for the node subprocess. Read them here
  // (not at call sites) so all callers get consistent error messaging. The
  // subprocess runs with reject: false, so a missing file would otherwise
  // silently return success. Using readFile (not access) per CLAUDE.md.
  //
  // Non-ENOENT errors (EACCES etc) are logged and returned as failures rather
  // than thrown — one caller (handleSelect) uses
  // `void playAnimation().then(...)` without a .catch().
  try {
    await readFile(dataPath)
  } catch (e: unknown) {
    if (isENOENT(e)) {
      return {
        success: false,
        message: 'No animation found. Run /think-back first to generate one.',
      }
    }
    logError(e)
    return {
      success: false,
      message: `Could not access animation data: ${toError(e).message}`,
    }
  }

  try {
    await readFile(playerPath)
  } catch (e: unknown) {
    if (isENOENT(e)) {
      return {
        success: false,
        message:
          'Player script not found. The player.js file is missing from the thinkback skill.',
      }
    }
    logError(e)
    return {
      success: false,
      message: `Could not access player script: ${toError(e).message}`,
    }
  }

  const inkInstance = instances.get(process.stdout)
  if (!inkInstance) {
    return { success: false, message: 'Failed to access terminal instance' }
  }

  inkInstance.enterAlternateScreen()
  try {
    await execa('node', [playerPath], {
      stdio: 'inherit',
      cwd: skillDir,
      reject: false,
    })
  } catch {
    // Animation may have been interrupted (e.g., Ctrl+C)
  } finally {
    inkInstance.exitAlternateScreen()
  }

  // Open the HTML file in browser for video download
  const htmlPath = join(skillDir, 'year_in_review.html')
  if (await pathExists(htmlPath)) {
    const platform = getPlatform()
    const openCmd =
      platform === 'macos'
        ? 'open'
        : platform === 'windows'
          ? 'start'
          : 'xdg-open'
    void execFileNoThrow(openCmd, [htmlPath])
  }

  return { success: true, message: 'Year in review animation complete!' }
}

export type ThinkbackInstallPhase =
  | 'checking'
  | 'installing-marketplace'
  | 'installing-plugin'
  | 'enabling-plugin'
  | 'ready'

export async function ensureThinkbackInstalled({
  onPhase,
  onProgress,
}: {
  onPhase: (phase: ThinkbackInstallPhase) => void
  onProgress: (message: string) => void
}): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const knownMarketplaces = await loadKnownMarketplacesConfig()
    const marketplaceName = getMarketplaceName()
    const marketplaceRepo = getMarketplaceRepo()
    const pluginId = getPluginId()
    const marketplaceInstalled = marketplaceName in knownMarketplaces

    const pluginAlreadyInstalled = isPluginInstalled(pluginId)

    if (!marketplaceInstalled) {
      onPhase('installing-marketplace')
      logForDebugging(`Installing marketplace ${marketplaceRepo}`)

      await addMarketplaceSource(
        { source: 'github', repo: marketplaceRepo },
        message => {
          onProgress(message)
        },
      )
      clearAllCaches()
      logForDebugging(`Marketplace ${marketplaceName} installed`)
    } else if (!pluginAlreadyInstalled) {
      // Refresh only when needed to avoid potentially destructive git operations
      onPhase('installing-marketplace')
      onProgress('Updating marketplace…')
      logForDebugging(`Refreshing marketplace ${marketplaceName}`)

      await refreshMarketplace(marketplaceName, message => {
        onProgress(message)
      })
      clearMarketplacesCache()
      clearAllCaches()
      logForDebugging(`Marketplace ${marketplaceName} refreshed`)
    }

    if (!pluginAlreadyInstalled) {
      onPhase('installing-plugin')
      logForDebugging(`Installing plugin ${pluginId}`)

      const result = await installSelectedPlugins([pluginId])

      if (result.failed.length > 0) {
        const errorMsg = result.failed
          .map(f => `${f.name}: ${f.error}`)
          .join(', ')
        throw new Error(`Failed to install plugin: ${errorMsg}`)
      }

      clearAllCaches()
      logForDebugging(`Plugin ${pluginId} installed`)
    } else {
      const { disabled } = await loadAllPlugins()
      const isDisabled = disabled.some(
        p => p.name === 'thinkback' || p.source?.includes(pluginId),
      )

      if (isDisabled) {
        onPhase('enabling-plugin')
        logForDebugging(`Enabling plugin ${pluginId}`)

        const enableResult = await enablePluginOp(pluginId)
        if (!enableResult.success) {
          throw new Error(`Failed to enable plugin: ${enableResult.message}`)
        }

        clearAllCaches()
        logForDebugging(`Plugin ${pluginId} enabled`)
      }
    }

    onPhase('ready')
    return { ok: true }
  } catch (error) {
    const err = toError(error)
    logError(err)
    return { ok: false, message: err.message }
  }
}

export type ThinkbackGenerativeAction = 'edit' | 'fix' | 'regenerate'

const EDIT_PROMPT =
  'Use the Skill tool to invoke the "thinkback" skill with mode=edit to modify my existing Claude Code year in review animation. Ask me what I want to change. When the animation is ready, tell the user to run /think-back again to play it.'

const FIX_PROMPT =
  'Use the Skill tool to invoke the "thinkback" skill with mode=fix to fix validation or rendering errors in my existing Claude Code year in review animation. Run the validator, identify errors, and fix them. When the animation is ready, tell the user to run /think-back again to play it.'

const REGENERATE_PROMPT =
  'Use the Skill tool to invoke the "thinkback" skill with mode=regenerate to create a completely new Claude Code year in review animation from scratch. Delete the existing animation and start fresh. When the animation is ready, tell the user to run /think-back again to play it.'

export function getThinkbackGenerativeActionPrompt(
  action: ThinkbackGenerativeAction,
): string {
  const prompts: Record<ThinkbackGenerativeAction, string> = {
    edit: EDIT_PROMPT,
    fix: FIX_PROMPT,
    regenerate: REGENERATE_PROMPT,
  }
  return prompts[action]
}

export async function checkThinkbackGenerated(
  skillDir: string,
): Promise<boolean> {
  const dataPath = join(skillDir, 'year_in_review.js')
  const exists = await pathExists(dataPath)
  logForDebugging(`Checking for ${dataPath}: ${exists ? 'found' : 'not found'}`)
  return exists
}
