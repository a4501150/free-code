import { basename } from 'path'
import React, { useMemo } from 'react'
import { FileEditToolDiff } from 'src/components/FileEditToolDiff.js'
import { Text } from '../../../ink.js'
import { FilePermissionDialog } from '../FilePermissionDialog/FilePermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import {
  computeNewContent,
  ideDiffSupport,
  parseFileEditInput,
  relativeToCwd,
} from './fileEditPermissionModel.js'

export function FileEditPermissionRequest(
  props: PermissionRequestProps,
): React.ReactNode {
  const parsed = parseFileEditInput(props.toolUseConfirm.input)
  const { file_path } = parsed

  // Single read drives the terminal diff preview. Memoized on the raw input so
  // we don't re-read the file on every render.
  const { oldContent, newContent } = useMemo(
    () => computeNewContent(parsed),
    [props.toolUseConfirm.input],
  )

  return (
    <FilePermissionDialog
      toolUseConfirm={props.toolUseConfirm}
      toolUseContext={props.toolUseContext}
      onDone={props.onDone}
      onReject={props.onReject}
      title="Edit file"
      subtitle={relativeToCwd(file_path)}
      question={
        <Text>
          Do you want to make this edit to{' '}
          <Text bold>{basename(file_path)}</Text>?
        </Text>
      }
      content={
        <FileEditToolDiff
          file_path={file_path}
          oldContent={oldContent}
          newContent={newContent}
        />
      }
      path={file_path}
      completionType="str_replace_single"
      parseInput={parseFileEditInput}
      ideDiffSupport={ideDiffSupport}
    />
  )
}
