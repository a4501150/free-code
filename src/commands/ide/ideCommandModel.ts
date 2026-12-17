import chalk from 'chalk'
import type { ScopedMcpServerConfig } from '../../services/mcp/types.js'
import { getCwd } from '../../utils/cwd.js'
import { execFileNoThrow } from '../../utils/execFileNoThrow.js'
import {
  type DetectedIDEInfo,
  detectIDEs,
  detectRunningIDEs,
  type IdeType,
  isJetBrainsIde,
  isSupportedJetBrainsTerminal,
  isSupportedTerminal,
  toIDEDisplayName,
} from '../../utils/ide.js'
import { getCurrentWorktreeSession } from '../../utils/worktree.js'

export async function findCurrentIDE(
  availableIDEs: DetectedIDEInfo[],
  dynamicMcpConfig?: Record<string, ScopedMcpServerConfig>,
): Promise<DetectedIDEInfo | null> {
  const currentConfig = dynamicMcpConfig?.ide
  if (
    !currentConfig ||
    (currentConfig.type !== 'sse-ide' && currentConfig.type !== 'ws-ide')
  ) {
    return null
  }
  for (const ide of availableIDEs) {
    if (ide.url === currentConfig.url) {
      return ide
    }
  }
  return null
}

export function getIdeOpenTarget(): {
  targetPath: string
  hasWorktreeSession: boolean
} {
  const worktreeSession = getCurrentWorktreeSession()
  return {
    targetPath: worktreeSession ? worktreeSession.worktreePath : getCwd(),
    hasWorktreeSession: !!worktreeSession,
  }
}

export function splitAvailableIDEs(detectedIDEs: DetectedIDEInfo[]): {
  availableIDEs: DetectedIDEInfo[]
  unavailableIDEs: DetectedIDEInfo[]
} {
  return {
    availableIDEs: detectedIDEs.filter(ide => ide.isValid),
    unavailableIDEs: detectedIDEs.filter(ide => !ide.isValid),
  }
}

export function canInstallExtensionOnRunningIdes({
  detectedCount,
  hasInstallHandler,
}: {
  detectedCount: number
  hasInstallHandler: boolean
}): boolean {
  return detectedCount === 0 && hasInstallHandler && !isSupportedTerminal()
}

export function buildIDEOpenSelectionOptions(
  availableIDEs: DetectedIDEInfo[],
): Array<{ label: string; value: string }> {
  return availableIDEs.map(ide => ({
    label: ide.name,
    value: ide.port.toString(),
  }))
}

export function findIDEOpenSelection(
  availableIDEs: DetectedIDEInfo[],
  value: string,
): DetectedIDEInfo | undefined {
  return availableIDEs.find(ide => ide.port === parseInt(value))
}

export function getIDEOpenDefaultValue(
  availableIDEs: DetectedIDEInfo[],
): string {
  return availableIDEs[0]?.port?.toString() ?? ''
}

export function buildRunningIDEOptions(
  runningIDEs: IdeType[],
): Array<{ label: string; value: IdeType }> {
  return runningIDEs.map(ide => ({
    label: toIDEDisplayName(ide),
    value: ide,
  }))
}

export function getRunningIDEDefaultValue(
  runningIDEs: IdeType[],
): IdeType | '' {
  return runningIDEs[0] ?? ''
}

export async function openProjectInIDE({
  selectedIDE,
  targetPath,
  hasWorktreeSession,
}: {
  selectedIDE: DetectedIDEInfo
  targetPath: string
  hasWorktreeSession: boolean
}): Promise<string> {
  const targetLabel = hasWorktreeSession ? 'worktree' : 'project'
  if (
    selectedIDE.name.toLowerCase().includes('vscode') ||
    selectedIDE.name.toLowerCase().includes('cursor') ||
    selectedIDE.name.toLowerCase().includes('windsurf')
  ) {
    const { code } = await execFileNoThrow('code', [targetPath])
    if (code === 0) {
      return `Opened ${targetLabel} in ${chalk.bold(selectedIDE.name)}`
    }
    return `Failed to open in ${selectedIDE.name}. Try opening manually: ${targetPath}`
  } else if (isSupportedJetBrainsTerminal()) {
    // JetBrains IDEs - they usually open via their CLI tools
    return `Please open the ${targetLabel} manually in ${chalk.bold(selectedIDE.name)}: ${targetPath}`
  }
  return `Please open the ${targetLabel} manually in ${chalk.bold(selectedIDE.name)}: ${targetPath}`
}

export function getIDEInstallSuccessMessage(ide: IdeType): string {
  if (isJetBrainsIde(ide)) {
    return (
      `Installed plugin to ${chalk.bold(toIDEDisplayName(ide))}\n` +
      `Please ${chalk.bold('restart your IDE')} completely for it to take effect`
    )
  }
  return `Installed extension to ${chalk.bold(toIDEDisplayName(ide))}`
}
