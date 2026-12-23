import { relative } from 'path'
import type { Attachment } from '../utils/attachments.js'
import { getCwd } from '../utils/cwd.js'
import { DiagnosticTrackingService } from '../services/diagnosticTracking.js'

type DiagnosticsAttachment = Extract<Attachment, { type: 'diagnostics' }>

export type DiagnosticsFileDisplay = {
  pathLabel: string
  sourceLabel: string
  diagnostics: Array<{
    severitySymbol: string
    line: number
    character: number
    message: string
    code?: string
    source?: string
  }>
}

export type DiagnosticsDisplayModel = {
  totalIssues: number
  fileCount: number
  files: DiagnosticsFileDisplay[]
}

export function buildDiagnosticsDisplayModel(
  attachment: DiagnosticsAttachment,
): DiagnosticsDisplayModel {
  const totalIssues = attachment.files.reduce(
    (sum, file) => sum + file.diagnostics.length,
    0,
  )
  const fileCount = attachment.files.length

  const files: DiagnosticsFileDisplay[] = attachment.files.map(file => {
    const sourceLabel = file.uri.startsWith('file://')
      ? '(file://)'
      : file.uri.startsWith('_claude_fs_right:')
        ? '(claude_fs_right)'
        : `(${file.uri.split(':')[0]})`
    const pathLabel = relative(
      getCwd(),
      file.uri.replace('file://', '').replace('_claude_fs_right:', ''),
    )
    return {
      pathLabel,
      sourceLabel,
      diagnostics: file.diagnostics.map(diagnostic => ({
        severitySymbol: DiagnosticTrackingService.getSeveritySymbol(
          diagnostic.severity,
        ),
        line: diagnostic.range.start.line + 1,
        character: diagnostic.range.start.character + 1,
        message: diagnostic.message,
        code: diagnostic.code,
        source: diagnostic.source,
      })),
    }
  })

  return { totalIssues, fileCount, files }
}
