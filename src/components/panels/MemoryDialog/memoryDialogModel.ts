import chalk from 'chalk'
import { mkdir } from 'fs/promises'
import { join } from 'path'
import { getOriginalCwd } from '../../../bootstrap/state.js'
import { getAutoMemPath, isAutoMemoryEnabled } from '../../../memdir/paths.js'
import * as teamMemPaths from '../../../memdir/teamMemPaths.js'
import { isAutoDreamEnabled } from '../../../services/autoDream/config.js'
import { readLastConsolidatedAt } from '../../../services/autoDream/consolidationLock.js'
import {
  getAgentMemoryDir,
  type AgentMemoryScope,
} from '../../../tools/AgentTool/agentMemory.js'
import { openPath } from '../../../utils/browser.js'
import { getMemoryFiles, type MemoryFileInfo } from '../../../utils/claudemd.js'
import {
  getClaudeConfigHomeDir,
  globalConfigDir,
} from '../../../utils/envUtils.js'
import { getDisplayPath } from '../../../utils/file.js'
import { formatRelativeTimeAgo } from '../../../utils/format.js'
import { projectIsInGitRepo } from '../../../utils/memory/versions.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../../../utils/settings/settings.js'

interface ExtendedMemoryFileInfo extends MemoryFileInfo {
  isNested?: boolean
  exists: boolean
}

export const OPEN_FOLDER_PREFIX = '__open_folder__'

/** The subset of an agent definition used to list agent-memory folders. */
export type MemoryDialogAgent = {
  agentType: string
  memory?: AgentMemoryScope
}

export type MemoryFileOption = {
  label: string
  value: string
  description: string
}

export async function loadMemoryDialogOptions(agentDefinitions: {
  activeAgents: MemoryDialogAgent[]
}): Promise<MemoryFileOption[]> {
  const existingMemoryFiles = await getMemoryFiles()

  // Create entries for User and Project AGENTS.md even if they don't exist
  const userMemoryPath = join(getClaudeConfigHomeDir(), 'AGENTS.md')
  const projectMemoryPath = join(getOriginalCwd(), 'AGENTS.md')

  const hasUserMemory = existingMemoryFiles.some(f => f.path === userMemoryPath)
  const hasProjectMemory = existingMemoryFiles.some(
    f => f.path === projectMemoryPath,
  )

  // Filter out AutoMem/TeamMem entrypoints: these are MEMORY.md files, and
  // /memory already surfaces "Open auto-memory folder" / "Open team memory
  // folder" options below. Listing the entrypoint file separately is redundant.
  const allMemoryFiles: ExtendedMemoryFileInfo[] = [
    ...existingMemoryFiles
      .filter(f => f.type !== 'AutoMem' && f.type !== 'TeamMem')
      .map(f => ({ ...f, exists: true })),
    ...(hasUserMemory
      ? []
      : [
          {
            path: userMemoryPath,
            type: 'User' as const,
            content: '',
            exists: false,
          },
        ]),
    ...(hasProjectMemory
      ? []
      : [
          {
            path: projectMemoryPath,
            type: 'Project' as const,
            content: '',
            exists: false,
          },
        ]),
  ]

  const depths = new Map<string, number>()
  const isGit = projectIsInGitRepo(getOriginalCwd())

  const memoryOptions: MemoryFileOption[] = allMemoryFiles.map(file => {
    const displayPath = getDisplayPath(file.path)
    const existsLabel = file.exists ? '' : ' (new)'

    const depth = file.parent ? (depths.get(file.parent) ?? 0) + 1 : 0
    depths.set(file.path, depth)
    const indent = depth > 0 ? '  '.repeat(depth - 1) : ''

    let label: string
    if (
      file.type === 'User' &&
      !file.isNested &&
      file.path === userMemoryPath
    ) {
      label = `User memory`
    } else if (
      file.type === 'Project' &&
      !file.isNested &&
      file.path === projectMemoryPath
    ) {
      label = `Project memory`
    } else if (depth > 0) {
      label = `${indent}L ${displayPath}${existsLabel}`
    } else {
      label = `${displayPath}`
    }

    let description: string
    if (file.type === 'User' && !file.isNested) {
      description = `Saved in ${globalConfigDir()}/AGENTS.md`
    } else if (
      file.type === 'Project' &&
      !file.isNested &&
      file.path === projectMemoryPath
    ) {
      description = `${isGit ? 'Checked in at' : 'Saved in'} ./AGENTS.md`
    } else if (file.parent) {
      description = '@-imported'
    } else if (file.isNested) {
      description = 'dynamically loaded'
    } else {
      description = ''
    }

    return {
      label,
      value: file.path,
      description,
    }
  })

  const folderOptions: MemoryFileOption[] = []

  if (isAutoMemoryEnabled()) {
    folderOptions.push({
      label: 'Open auto-memory folder',
      value: `${OPEN_FOLDER_PREFIX}${getAutoMemPath()}`,
      description: '',
    })

    // Team memory directly below auto-memory (team dir is a subdir of auto dir)
    if (teamMemPaths.isTeamMemoryEnabled()) {
      folderOptions.push({
        label: 'Open team memory folder',
        value: `${OPEN_FOLDER_PREFIX}${teamMemPaths.getTeamMemPath()}`,
        description: '',
      })
    }

    for (const agent of agentDefinitions.activeAgents) {
      if (agent.memory) {
        const agentDir = getAgentMemoryDir(agent.agentType, agent.memory)
        folderOptions.push({
          label: `Open ${chalk.bold(agent.agentType)} agent memory`,
          value: `${OPEN_FOLDER_PREFIX}${agentDir}`,
          description: `${agent.memory} scope`,
        })
      }
    }
  }

  memoryOptions.push(...folderOptions)
  return memoryOptions
}

export function resolveInitialMemoryPath(
  options: readonly MemoryFileOption[],
  lastSelectedPath: string | undefined,
): string {
  return lastSelectedPath && options.some(opt => opt.value === lastSelectedPath)
    ? lastSelectedPath
    : options[0]?.value || ''
}

export type MemoryToggleState = {
  autoMemoryOn: boolean
  sessionMemoryOn: boolean
  autoDreamOn: boolean
  showDreamRow: boolean
}

export function getInitialMemoryToggleState(): MemoryToggleState {
  return {
    autoMemoryOn: isAutoMemoryEnabled(),
    sessionMemoryOn: getInitialSettings()?.sessionMemory ?? false,
    autoDreamOn: isAutoDreamEnabled(),
    // Dream row is only meaningful when auto-memory is on (dream consolidates
    // that dir). Snapshot at mount so the row doesn't vanish mid-navigation
    // if the user toggles auto-memory off.
    showDreamRow: isAutoMemoryEnabled(),
  }
}

export function setAutoMemoryPreference(enabled: boolean): void {
  updateSettingsForSource('userSettings', { autoMemoryEnabled: enabled })
}

export function setSessionMemoryPreference(enabled: boolean): void {
  updateSettingsForSource('userSettings', { sessionMemory: enabled })
}

export function setAutoDreamPreference(enabled: boolean): void {
  updateSettingsForSource('userSettings', { autoDreamEnabled: enabled })
}

export function loadLastDreamAt(): Promise<number | null> {
  return readLastConsolidatedAt()
}

export function formatDreamStatus(
  isDreamRunning: boolean,
  lastDreamAt: number | null,
): string {
  if (isDreamRunning) return 'running'
  if (lastDreamAt === null) return '' // stat in flight
  if (lastDreamAt === 0) return 'never'
  return `last ran ${formatRelativeTimeAgo(new Date(lastDreamAt))}`
}

export async function openMemoryFolder(folderPath: string): Promise<void> {
  // Ensure folder exists before opening (idempotent; swallow
  // permission errors)
  await mkdir(folderPath, { recursive: true }).catch(() => {})
  await openPath(folderPath)
}
