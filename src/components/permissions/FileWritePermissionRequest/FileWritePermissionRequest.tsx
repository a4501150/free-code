import { basename } from 'path'
import React, { useMemo } from 'react'
import { Text } from '../../../ink.js'
import { FilePermissionDialog } from '../FilePermissionDialog/FilePermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import { FileWriteTool } from '../../../tools/FileWriteTool/FileWriteTool.js'
import { FileWriteToolDiff } from './FileWriteToolDiff.js'
import {
  getFileWriteActionText,
  ideDiffSupport,
  readOldFileState,
  relativeToCwd,
} from './fileWritePermissionModel.js'

export function FileWritePermissionRequest(
  props: PermissionRequestProps,
): React.ReactNode {
  const parsed = FileWriteTool.inputSchema.parse(props.toolUseConfirm.input)
  const { file_path, content } = parsed

  // Single read drives both UI text ("Create" vs "Overwrite") and the diff
  // shown by FileWriteToolDiff — avoids a redundant existsSync stat that would
  // block first-mount commit on slow/networked filesystems.
  const { fileExists, oldContent } = useMemo(
    () => readOldFileState(file_path),
    [file_path],
  )

  const actionText = getFileWriteActionText(fileExists)

  return (
    <FilePermissionDialog
      toolUseConfirm={props.toolUseConfirm}
      toolUseContext={props.toolUseContext}
      onDone={props.onDone}
      onReject={props.onReject}
      title={fileExists ? 'Overwrite file' : 'Create file'}
      subtitle={relativeToCwd(file_path)}
      question={
        <Text>
          Do you want to {actionText} <Text bold>{basename(file_path)}</Text>?
        </Text>
      }
      content={
        <FileWriteToolDiff
          file_path={file_path}
          content={content}
          fileExists={fileExists}
          oldContent={oldContent}
        />
      }
      path={file_path}
      completionType="write_file_single"
      parseInput={input => FileWriteTool.inputSchema.parse(input)}
      ideDiffSupport={ideDiffSupport}
    />
  )
}
