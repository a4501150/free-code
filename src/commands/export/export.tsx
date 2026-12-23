import React from 'react'
import { ExportDialog } from '../../components/ExportDialog.js'
import type { ToolUseContext } from '../../Tool.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  buildDefaultExportFilename,
  exportConversationToFile,
  extractFirstPrompt,
} from '../../utils/exportModel.js'
import { renderMessagesToPlainText } from '../../utils/exportRenderer.js'

export {
  extractFirstPrompt,
  sanitizeFilename,
} from '../../utils/exportModel.js'

async function exportWithReactRenderer(
  context: ToolUseContext,
): Promise<string> {
  const tools = context.options.tools || []
  return renderMessagesToPlainText(context.messages, tools)
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: ToolUseContext,
  args: string,
): Promise<React.ReactNode> {
  const content = await exportWithReactRenderer(context)

  const filename = args.trim()
  if (filename) {
    const result = exportConversationToFile(filename, content)
    onDone(result.message)
    return null
  }

  const firstPrompt = extractFirstPrompt(context.messages)
  const defaultFilename = buildDefaultExportFilename(firstPrompt)

  return (
    <ExportDialog
      content={content}
      defaultFilename={defaultFilename}
      onDone={result => {
        onDone(result.message)
      }}
    />
  )
}
