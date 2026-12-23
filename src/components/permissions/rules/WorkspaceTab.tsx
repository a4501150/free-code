import * as React from 'react'
import { useCallback, useEffect } from 'react'
import type { CommandResultDisplay } from '../../../commands.js'
import { Select } from '../../../components/CustomSelect/select.js'
import { getOriginalCwd } from '../../../bootstrap/state.js'
import { Box, Text } from '../../../ink.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import { useTabHeaderFocus } from '../../design-system/Tabs.js'
import {
  ADD_WORKSPACE_DIRECTORY_VALUE,
  buildWorkspaceDirectoryOptions,
  findWorkspaceDirectory,
  getWorkspaceDirectoryItems,
  type WorkspaceDirectoryItem,
} from './workspaceTabModel.js'

type Props = {
  onExit: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  toolPermissionContext: ToolPermissionContext
  onRequestAddDirectory: () => void
  onRequestRemoveDirectory: (path: string) => void
  onHeaderFocusChange?: (focused: boolean) => void
}

export function WorkspaceTab({
  onExit,
  toolPermissionContext,
  onRequestAddDirectory,
  onRequestRemoveDirectory,
  onHeaderFocusChange,
}: Props): React.ReactNode {
  const { headerFocused, focusHeader } = useTabHeaderFocus()
  useEffect(() => {
    onHeaderFocusChange?.(headerFocused)
  }, [headerFocused, onHeaderFocusChange])
  const additionalDirectories = React.useMemo(
    (): WorkspaceDirectoryItem[] =>
      getWorkspaceDirectoryItems(toolPermissionContext),
    [toolPermissionContext],
  )

  const handleDirectorySelect = useCallback(
    (selectedValue: string) => {
      if (selectedValue === ADD_WORKSPACE_DIRECTORY_VALUE) {
        onRequestAddDirectory()
        return
      }

      const directory = findWorkspaceDirectory(
        additionalDirectories,
        selectedValue,
      )
      if (directory && directory.isDeletable) {
        onRequestRemoveDirectory(directory.path)
      }
    },
    [additionalDirectories, onRequestAddDirectory, onRequestRemoveDirectory],
  )

  const handleCancel = useCallback(
    () => onExit('Workspace dialog dismissed', { display: 'system' }),
    [onExit],
  )

  const options = React.useMemo(
    () => buildWorkspaceDirectoryOptions(additionalDirectories),
    [additionalDirectories],
  )

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" marginTop={1} marginLeft={2} gap={1}>
        <Text>{`-  ${getOriginalCwd()}`}</Text>
        <Text dimColor>(Original working directory)</Text>
      </Box>
      <Select
        options={options}
        onChange={handleDirectorySelect}
        onCancel={handleCancel}
        visibleOptionCount={Math.min(10, options.length)}
        onUpFromFirstItem={focusHeader}
        isDisabled={headerFocused}
      />
    </Box>
  )
}
