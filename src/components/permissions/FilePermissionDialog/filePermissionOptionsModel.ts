import { basename, sep } from 'path'
import { getOriginalCwd } from '../../../bootstrap/state.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import { getShortcutDisplay } from '../../../keybindings/shortcutFormat.js'
import { getClaudeConfigHomeDir } from '../../../utils/envUtils.js'
import { expandPath, getDirectoryForPath } from '../../../utils/path.js'
import {
  normalizeCaseForComparison,
  pathInAllowedWorkingPath,
} from '../../../utils/permissions/filesystem.js'

export type FileOperationType = 'read' | 'write' | 'create'

export type SessionOptionScope = 'claude-folder' | 'global-claude-folder'

export type FilePermissionSessionOption =
  | { kind: 'claude-folder'; scope: SessionOptionScope }
  | { kind: 'allowed'; operationType: FileOperationType }
  | {
      kind: 'other-directory'
      operationType: FileOperationType
      directoryName: string
    }

export type FilePermissionOptionModel = {
  modeCycleShortcut: string
  session: FilePermissionSessionOption
}

/**
 * Check if a path is within the project's .claude/ folder.
 * This is used to determine whether to show the special ".claude folder" permission option.
 */
export function isInClaudeFolder(filePath: string): boolean {
  const absolutePath = expandPath(filePath)
  const claudeFolderPath = expandPath(`${getOriginalCwd()}/.claude`)

  const normalizedAbsolutePath = normalizeCaseForComparison(absolutePath)
  const normalizedClaudeFolderPath =
    normalizeCaseForComparison(claudeFolderPath)

  // Path must start with the .claude folder path (and be inside it, not just the folder itself)
  return (
    normalizedAbsolutePath.startsWith(
      normalizedClaudeFolderPath + sep.toLowerCase(),
    ) ||
    // Also match case where sep is / on posix systems
    normalizedAbsolutePath.startsWith(normalizedClaudeFolderPath + '/')
  )
}

/**
 * Check if a path is within the global ~/.freecode/ folder.
 * This is used to determine whether to show the special ".claude folder" permission option
 * for files in the user's home directory.
 */
export function isInGlobalClaudeFolder(filePath: string): boolean {
  const absolutePath = expandPath(filePath)
  const globalClaudeFolderPath = getClaudeConfigHomeDir()

  const normalizedAbsolutePath = normalizeCaseForComparison(absolutePath)
  const normalizedGlobalClaudeFolderPath = normalizeCaseForComparison(
    globalClaudeFolderPath,
  )

  return (
    normalizedAbsolutePath.startsWith(
      normalizedGlobalClaudeFolderPath + sep.toLowerCase(),
    ) ||
    normalizedAbsolutePath.startsWith(normalizedGlobalClaudeFolderPath + '/')
  )
}

export function getFilePermissionOptionModel({
  filePath,
  toolPermissionContext,
  operationType = 'write',
}: {
  filePath: string
  toolPermissionContext: ToolPermissionContext
  operationType?: FileOperationType
}): FilePermissionOptionModel {
  const modeCycleShortcut = getShortcutDisplay('chat:cycleMode', 'Chat')

  const inAllowedPath = pathInAllowedWorkingPath(
    filePath,
    toolPermissionContext,
  )
  const inClaudeFolder = isInClaudeFolder(filePath)
  const inGlobalClaudeFolder = isInGlobalClaudeFolder(filePath)

  // Option 2: For .claude/ folder, show special option instead of generic session option
  // Note: Session-level options are always shown since they only affect in-memory
  // state, not persisted settings.
  if ((inClaudeFolder || inGlobalClaudeFolder) && operationType !== 'read') {
    return {
      modeCycleShortcut,
      session: {
        kind: 'claude-folder',
        scope: inGlobalClaudeFolder ? 'global-claude-folder' : 'claude-folder',
      },
    }
  }

  if (inAllowedPath) {
    return { modeCycleShortcut, session: { kind: 'allowed', operationType } }
  }

  const dirPath = getDirectoryForPath(filePath)
  return {
    modeCycleShortcut,
    session: {
      kind: 'other-directory',
      operationType,
      directoryName: basename(dirPath) || 'this directory',
    },
  }
}
