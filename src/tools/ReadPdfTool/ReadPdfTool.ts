import * as path from 'path'
import { z } from 'zod/v4'
import { FilesystemPermissionRequest } from '../../components/permissions/FilesystemPermissionRequest/FilesystemPermissionRequest.js'
import type { ToolUseContext } from '../../Tool.js'
import { buildTool, type ToolDef } from '../../Tool.js'
import type {
  DomainBase64Source,
  DomainUserContentBlock,
} from '../../types/domain.js'
import { getCwd } from '../../utils/cwd.js'
import { createUserMessage } from '../../utils/messages.js'
import { expandPath } from '../../utils/path.js'
import { extractPdfText, renderPdfPages } from '../../utils/pdf.js'
import { isPDFExtension } from '../../utils/pdfUtils.js'
import {
  checkReadPermissionForTool,
  matchingRuleForInput,
} from '../../utils/permissions/filesystem.js'
import type { PermissionDecision } from '../../utils/permissions/PermissionResult.js'
import { matchWildcardPattern } from '../../utils/permissions/shellRuleMatching.js'
import {
  DESCRIPTION,
  getReadPdfToolPrompt,
  READ_PDF_TOOL_NAME,
} from './prompt.js'
import {
  getToolUseSummary,
  renderToolResultMessage,
  renderToolUseMessage,
  userFacingName,
} from './UI.js'

const inputSchema = z.strictObject({
  file_path: z.string().describe('Path to the PDF file.'),
  pages: z
    .string()
    .optional()
    .describe(
      'Pages to read, 1-indexed, for example "1-5,8" or "3-". Omit to read all pages.',
    ),
  mode: z
    .enum(['text', 'images'])
    .optional()
    .describe(
      '"text" (default) extracts selectable text; "images" renders page images for scans, figures, or layout.',
    ),
  dpi: z
    .number()
    .positive()
    .optional()
    .describe('Image resolution in DPI when mode is "images". Default 150.'),
  format: z
    .enum(['png', 'jpeg'])
    .optional()
    .describe('Image format when mode is "images". Default "png".'),
  password: z
    .string()
    .optional()
    .describe('Password for an encrypted PDF, if any.'),
})
type InputSchema = typeof inputSchema

const imageInfoSchema = z.object({
  page: z.number(),
  width: z.number(),
  height: z.number(),
  mediaType: z.enum(['image/png', 'image/jpeg']),
})

const outputSchema = z.object({
  filePath: z.string(),
  pageCount: z.number(),
  pages: z.array(z.number()),
  mode: z.enum(['text', 'images']),
  text: z.string().optional(),
  dpi: z.number().optional(),
  images: z.array(imageInfoSchema).optional(),
})
type OutputSchema = typeof outputSchema

export type Input = z.infer<InputSchema>
export type Output = z.infer<OutputSchema>

export const ReadPdfTool = buildTool({
  renderPermissionRequest: () => FilesystemPermissionRequest,

  name: READ_PDF_TOOL_NAME,
  maxResultSizeChars: Infinity,
  async description() {
    return DESCRIPTION
  },
  async prompt() {
    return getReadPdfToolPrompt()
  },
  get inputSchema(): InputSchema {
    return inputSchema
  },
  get outputSchema(): OutputSchema {
    return outputSchema
  },
  userFacingName,
  compactParamKeys: ['file_path', 'pages', 'mode'],
  getToolUseSummary,
  getActivityDescription(input) {
    const summary = getToolUseSummary(input)
    return summary ? `Reading PDF ${summary}` : 'Reading PDF'
  },
  isConcurrencySafe() {
    return false
  },
  isReadOnly() {
    return true
  },
  toAutoClassifierInput(input) {
    return input.file_path
  },
  isSearchOrReadCommand() {
    return { isSearch: false, isRead: true }
  },
  getPath({ file_path }): string {
    return file_path || getCwd()
  },
  backfillObservableInput(input) {
    if (typeof input.file_path === 'string') {
      input.file_path = expandPath(input.file_path)
    }
  },
  async preparePermissionMatcher({ file_path }) {
    return pattern => matchWildcardPattern(pattern, file_path)
  },
  async checkPermissions(input, context): Promise<PermissionDecision> {
    const appState = context.getAppState()
    return checkReadPermissionForTool(
      ReadPdfTool,
      input,
      appState.toolPermissionContext,
    )
  },
  renderToolUseMessage,
  renderToolResultMessage,
  extractSearchText() {
    return ''
  },
  async validateInput({ file_path }, toolUseContext: ToolUseContext) {
    const fullFilePath = expandPath(file_path)
    if (!isPDFExtension(path.extname(fullFilePath))) {
      return {
        result: false,
        message: `${READ_PDF_TOOL_NAME} only reads PDF files. Use Read for text files, source code, images, and notebooks.`,
        errorCode: 2,
      }
    }

    const appState = toolUseContext.getAppState()
    const denyRule = matchingRuleForInput(
      fullFilePath,
      appState.toolPermissionContext,
      'read',
      'deny',
    )
    if (denyRule !== null) {
      return {
        result: false,
        message:
          'File is in a directory that is denied by your permission settings.',
        errorCode: 1,
      }
    }

    return { result: true }
  },
  async call(input, _context) {
    const fullFilePath = expandPath(input.file_path)
    const mode = input.mode ?? 'text'

    if (mode === 'images') {
      const rendered = await renderPdfPages(fullFilePath, {
        pages: input.pages,
        dpi: input.dpi,
        format: input.format,
        password: input.password,
      })
      const content: DomainUserContentBlock[] = []
      for (const image of rendered.images) {
        content.push({
          type: 'text',
          text: `PDF page ${image.page} (${image.width}x${image.height})`,
        })
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: image.mediaType as DomainBase64Source['media_type'],
            data: image.base64,
          },
        })
      }

      return {
        data: {
          filePath: fullFilePath,
          pageCount: rendered.pageCount,
          pages: rendered.pages,
          mode: 'images' as const,
          dpi: rendered.dpi,
          images: rendered.images.map(({ page, width, height, mediaType }) => ({
            page,
            width,
            height,
            mediaType,
          })),
        },
        ...(content.length > 0
          ? {
              newMessages: [createUserMessage({ content, isMeta: true })],
            }
          : {}),
      }
    }

    const extracted = await extractPdfText(fullFilePath, {
      pages: input.pages,
      password: input.password,
    })
    const hint = extracted.hasText
      ? ''
      : `\n\nNo selectable text was extracted from the selected pages. This PDF may be scanned or image-only; call ${READ_PDF_TOOL_NAME} with mode: "images" to render pages as images.`
    return {
      data: {
        filePath: fullFilePath,
        pageCount: extracted.pageCount,
        pages: extracted.pages,
        mode: 'text' as const,
        text: extracted.text + hint,
      },
    }
  },
  mapToolResultToToolResultBlockParam(data, toolUseID) {
    const content =
      data.mode === 'images'
        ? `PDF: ${data.filePath} (${data.pageCount} pages). Rendered ${data.pages.length} page(s) as images: ${data.pages.join(', ')}.`
        : (data.text ?? '')
    return {
      tool_use_id: toolUseID,
      type: 'tool_result',
      content,
    }
  },
} satisfies ToolDef<InputSchema, Output>)
