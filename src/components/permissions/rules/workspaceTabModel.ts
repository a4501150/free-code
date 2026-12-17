import figures from 'figures'
import type { ToolPermissionContext } from '../../../Tool.js'

export const ADD_WORKSPACE_DIRECTORY_VALUE = 'add-directory'

export type WorkspaceDirectoryItem = {
  path: string
  isCurrent: boolean
  isDeletable: boolean
}

export function getWorkspaceDirectoryItems(
  toolPermissionContext: ToolPermissionContext,
): WorkspaceDirectoryItem[] {
  return Array.from(
    toolPermissionContext.additionalWorkingDirectories.keys(),
  ).map(path => ({
    path,
    isCurrent: false,
    isDeletable: true,
  }))
}

export function buildWorkspaceDirectoryOptions(
  directories: WorkspaceDirectoryItem[],
): Array<{ label: string; value: string }> {
  const opts = directories.map(dir => ({
    label: dir.path,
    value: dir.path,
  }))
  opts.push({
    label: `Add directory${figures.ellipsis}`,
    value: ADD_WORKSPACE_DIRECTORY_VALUE,
  })
  return opts
}

export function findWorkspaceDirectory(
  directories: WorkspaceDirectoryItem[],
  selectedValue: string,
): WorkspaceDirectoryItem | undefined {
  return directories.find(d => d.path === selectedValue)
}
