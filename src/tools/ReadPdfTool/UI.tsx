import * as React from 'react'
import { FilePathLink } from '../../components/FilePathLink.js'
import { MessageResponse } from '../../components/MessageResponse.js'
import { Text } from '../../ink.js'
import { getDisplayPath } from '../../utils/file.js'
import type { Input, Output } from './ReadPdfTool.js'

export function renderToolUseMessage(
  { file_path, pages, mode }: Partial<Input>,
  { verbose }: { verbose: boolean },
): React.ReactNode {
  if (!file_path) {
    return null
  }

  const displayPath = verbose ? file_path : getDisplayPath(file_path)
  const labels: string[] = []
  if (pages) {
    labels.push(`pages ${pages}`)
  }
  if (mode === 'images') {
    labels.push('images')
  }

  return (
    <>
      <FilePathLink filePath={file_path}>{displayPath}</FilePathLink>
      {labels.length > 0 ? ` · ${labels.join(' · ')}` : ''}
    </>
  )
}

export function renderToolResultMessage(output: Output): React.ReactNode {
  const count = output.pages.length
  return (
    <MessageResponse height={1}>
      <Text>
        Read PDF ({count} {count === 1 ? 'page' : 'pages'}, {output.mode})
      </Text>
    </MessageResponse>
  )
}

export function getToolUseSummary(
  input: Partial<Input> | undefined,
): string | null {
  return input?.file_path ? getDisplayPath(input.file_path) : null
}

export function userFacingName(): string {
  return 'ReadPDF'
}
