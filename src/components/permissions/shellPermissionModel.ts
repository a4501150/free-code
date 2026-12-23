import { basename } from 'path'
import { getOriginalCwd } from '../../bootstrap/state.js'
import type { PermissionUpdate } from '../../utils/permissions/PermissionUpdateSchema.js'
import { permissionRuleExtractPrefix } from '../../utils/permissions/shellRuleMatching.js'

export type ShellSuggestionSummary = {
  readPaths: string[]
  directories: string[]
  shellCommands: string[]
  allPaths: string[]
  hasDirectories: boolean
  hasReadPaths: boolean
  hasCommands: boolean
  cwd: string
}

export function summarizeShellSuggestions(
  suggestions: PermissionUpdate[],
  shellToolName: string,
  commandTransform?: (command: string) => string,
): ShellSuggestionSummary {
  const allRules = suggestions
    .filter(s => s.type === 'addRules')
    .flatMap(s => s.rules || [])

  const readRules = allRules.filter(r => r.toolName === 'Read')
  const shellRules = allRules.filter(r => r.toolName === shellToolName)

  const directories = suggestions
    .filter(s => s.type === 'addDirectories')
    .flatMap(s => s.directories || [])

  const readPaths = readRules
    .map(r => r.ruleContent?.replace('/**', '') || '')
    .filter(p => p)

  const shellCommands = [
    ...new Set(
      shellRules.flatMap(rule => {
        if (!rule.ruleContent) return []
        const command =
          permissionRuleExtractPrefix(rule.ruleContent) ?? rule.ruleContent
        return commandTransform ? commandTransform(command) : command
      }),
    ),
  ]

  const hasDirectories = directories.length > 0
  const hasReadPaths = readPaths.length > 0
  const hasCommands = shellCommands.length > 0

  return {
    readPaths,
    directories,
    shellCommands,
    allPaths: [...directories, ...readPaths],
    hasDirectories,
    hasReadPaths,
    hasCommands,
    cwd: getOriginalCwd(),
  }
}

export function hasNonShellSuggestions(
  suggestions: PermissionUpdate[],
  shellToolName: string,
): boolean {
  return suggestions.some(
    s =>
      s.type === 'addDirectories' ||
      (s.type === 'addRules' &&
        s.rules?.some(r => r.toolName !== shellToolName)),
  )
}

export function canUseEditableShellPrefix({
  suggestions,
  shellToolName,
  editablePrefix,
  hasChangeHandler,
}: {
  suggestions: PermissionUpdate[]
  shellToolName: string
  editablePrefix: string | undefined
  hasChangeHandler: boolean
}): boolean {
  return (
    editablePrefix !== undefined &&
    hasChangeHandler &&
    !hasNonShellSuggestions(suggestions, shellToolName)
  )
}

export function getSuggestionPathName(path: string): string {
  return basename(path) || path
}

export function isCommandListTruncated(commands: string[]): boolean {
  return commands.join(', ').length > 50
}

export function getCommandListNames(commands: string[]): {
  leading: string[]
  last?: string
} {
  if (commands.length === 0) return { leading: [] }
  if (commands.length === 1) return { leading: [], last: commands[0] }
  return {
    leading: commands.slice(0, -1),
    last: commands.slice(-1)[0],
  }
}
