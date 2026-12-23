import React from 'react'
import { Box, Text } from '../ink.js'
import type { Attachment } from '../utils/attachments.js'
import { CtrlOToExpand } from './CtrlOToExpand.js'
import { MessageResponse } from './MessageResponse.js'
import { buildDiagnosticsDisplayModel } from './diagnosticsDisplayModel.js'

type DiagnosticsAttachment = Extract<Attachment, { type: 'diagnostics' }>

type DiagnosticsDisplayProps = {
  attachment: DiagnosticsAttachment
  verbose: boolean
}

export function DiagnosticsDisplay({
  attachment,
  verbose,
}: DiagnosticsDisplayProps): React.ReactNode {
  if (attachment.files.length === 0) return null

  const { totalIssues, fileCount, files } =
    buildDiagnosticsDisplayModel(attachment)

  if (verbose) {
    return (
      <Box flexDirection="column">
        {files.map((file, fileIndex) => (
          <React.Fragment key={fileIndex}>
            <MessageResponse>
              <Text dimColor wrap="wrap">
                <Text bold>{file.pathLabel}</Text>{' '}
                <Text dimColor>{file.sourceLabel}</Text>:
              </Text>
            </MessageResponse>
            {file.diagnostics.map((diagnostic, diagIndex) => (
              <MessageResponse key={diagIndex}>
                <Text dimColor wrap="wrap">
                  {'  '}
                  {diagnostic.severitySymbol}
                  {' [Line '}
                  {diagnostic.line}:{diagnostic.character}
                  {'] '}
                  {diagnostic.message}
                  {diagnostic.code ? ` [${diagnostic.code}]` : ''}
                  {diagnostic.source ? ` (${diagnostic.source})` : ''}
                </Text>
              </MessageResponse>
            ))}
          </React.Fragment>
        ))}
      </Box>
    )
  } else {
    return (
      <MessageResponse>
        <Text dimColor wrap="wrap">
          Found <Text bold>{totalIssues}</Text> new diagnostic{' '}
          {totalIssues === 1 ? 'issue' : 'issues'} in {fileCount}{' '}
          {fileCount === 1 ? 'file' : 'files'} <CtrlOToExpand />
        </Text>
      </MessageResponse>
    )
  }
}
