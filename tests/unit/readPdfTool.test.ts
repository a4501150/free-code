import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getEmptyToolPermissionContext,
  type ToolUseContext,
} from '../../src/Tool.js'
import { ReadPdfTool } from '../../src/tools/ReadPdfTool/ReadPdfTool.js'
import {
  extractPdfText,
  parsePdfPageSelection,
  renderPdfPages,
} from '../../src/utils/pdf.js'

const SIMPLE_PDF = `%PDF-1.1
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length 44 >>stream
BT /F1 24 Tf 50 100 Td (Hello PDF) Tj ET
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
trailer<< /Root 1 0 R /Size 6 >>
%%EOF
`

const tempDirs: string[] = []

async function writeTempPdf(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'readpdf-test-'))
  tempDirs.push(dir)
  const filePath = join(dir, 'sample.pdf')
  await writeFile(filePath, SIMPLE_PDF)
  return filePath
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

const context = {
  getAppState: () => ({
    toolPermissionContext: getEmptyToolPermissionContext(),
  }),
} as ToolUseContext

describe('parsePdfPageSelection', () => {
  test('supports single pages, ranges, open ranges, and omissions', () => {
    expect(parsePdfPageSelection(undefined, 4)).toEqual([1, 2, 3, 4])
    expect(parsePdfPageSelection('3,1-2', 4)).toEqual([3, 1, 2])
    expect(parsePdfPageSelection('3-', 4)).toEqual([3, 4])
    expect(parsePdfPageSelection('-2', 4)).toEqual([1, 2])
  })

  test('rejects invalid and out-of-range selections', () => {
    expect(() => parsePdfPageSelection('0', 4)).toThrow(/out of range/)
    expect(() => parsePdfPageSelection('5', 4)).toThrow(/out of range/)
    expect(() => parsePdfPageSelection('3-1', 4)).toThrow(/start page/)
    expect(() => parsePdfPageSelection('abc', 4)).toThrow(/Invalid pages/)
  })
})

describe('ReadPDF tool', () => {
  test('accepts text and image request parameters', () => {
    expect(
      ReadPdfTool.inputSchema.safeParse({
        file_path: '/repo/spec.pdf',
        pages: '1-2',
        mode: 'images',
        dpi: 200,
        format: 'jpeg',
        password: 'secret',
      }).success,
    ).toBe(true)
  })

  test('extracts text from a PDF', async () => {
    const pdfPath = await writeTempPdf()
    const result = await extractPdfText(pdfPath)
    expect(result.pageCount).toBe(1)
    expect(result.pages).toEqual([1])
    expect(result.hasText).toBe(true)
    expect(result.text).toContain('--- Page 1 ---')
    expect(result.text).toContain('Hello PDF')
  })

  test('renders PDF pages to images', async () => {
    const pdfPath = await writeTempPdf()
    const rendered = await renderPdfPages(pdfPath, { dpi: 72, format: 'png' })
    expect(rendered.images).toHaveLength(1)
    expect(rendered.images[0]).toMatchObject({
      page: 1,
      mediaType: 'image/png',
    })
    const bytes = Buffer.from(rendered.images[0]!.base64, 'base64')
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  })

  test('rejects non-PDF files and accepts PDF files in validateInput', async () => {
    const pdfPath = await writeTempPdf()
    const nonPdf = await ReadPdfTool.validateInput?.(
      { file_path: '/repo/spec.txt' },
      context,
    )
    expect(nonPdf).toMatchObject({ result: false, errorCode: 2 })
    const pdf = await ReadPdfTool.validateInput?.(
      { file_path: pdfPath },
      context,
    )
    expect(pdf).toEqual({ result: true })
  })

  test('tool call returns text and page-image messages', async () => {
    const pdfPath = await writeTempPdf()
    const textResult = await ReadPdfTool.call({ file_path: pdfPath }, context)
    expect(ReadPdfTool.outputSchema.safeParse(textResult.data).success).toBe(
      true,
    )
    expect(textResult.data.text).toContain('Hello PDF')

    const imageResult = await ReadPdfTool.call(
      { file_path: pdfPath, mode: 'images', dpi: 72 },
      context,
    )
    expect(ReadPdfTool.outputSchema.safeParse(imageResult.data).success).toBe(
      true,
    )
    expect(imageResult.newMessages).toHaveLength(1)
  })
})
