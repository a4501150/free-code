import { basename } from 'path'
import React, { Suspense, use, useMemo } from 'react'
import { FileEditToolDiff } from 'src/components/FileEditToolDiff.js'
import { Text } from '../../../ink.js'
import type { SedEditInfo } from '../../../tools/BashTool/sedEditParser.js'
import { FilePermissionDialog } from '../FilePermissionDialog/FilePermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import {
  computeSedEditPreview,
  loadSedFileContent,
  parseSedPermissionInput,
  relativeToCwd,
  type SedFileReadResult,
} from './sedEditPermissionModel.js'

type SedEditPermissionRequestProps = PermissionRequestProps & {
  sedInfo: SedEditInfo
}

export function SedEditPermissionRequest({
  sedInfo,
  ...props
}: SedEditPermissionRequestProps): React.ReactNode {
  const { filePath } = sedInfo

  const contentPromise = useMemo(() => loadSedFileContent(filePath), [filePath])

  return (
    <Suspense fallback={null}>
      <SedEditPermissionRequestInner
        sedInfo={sedInfo}
        contentPromise={contentPromise}
        {...props}
      />
    </Suspense>
  )
}

function SedEditPermissionRequestInner({
  sedInfo,
  contentPromise,
  ...props
}: SedEditPermissionRequestProps & {
  contentPromise: Promise<SedFileReadResult>
}): React.ReactNode {
  const { filePath } = sedInfo
  const { oldContent, fileExists } = use(contentPromise)

  const { newContent, hasChanges, noChangesMessage } = useMemo(
    () => computeSedEditPreview(oldContent, fileExists, sedInfo),
    [oldContent, fileExists, sedInfo],
  )

  return (
    <FilePermissionDialog
      toolUseConfirm={props.toolUseConfirm}
      toolUseContext={props.toolUseContext}
      onDone={props.onDone}
      onReject={props.onReject}
      title="Edit file"
      subtitle={relativeToCwd(filePath)}
      question={
        <Text>
          Do you want to make this edit to{' '}
          <Text bold>{basename(filePath)}</Text>?
        </Text>
      }
      content={
        hasChanges ? (
          <FileEditToolDiff
            file_path={filePath}
            oldContent={oldContent}
            newContent={newContent}
          />
        ) : (
          <Text dimColor>{noChangesMessage}</Text>
        )
      }
      path={filePath}
      completionType="str_replace_single"
      parseInput={input => parseSedPermissionInput(input, filePath, newContent)}
    />
  )
}
