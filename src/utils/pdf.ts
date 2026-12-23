import { createJimp } from '@jimp/core'
import jpeg from '@jimp/js-jpeg'
import png from '@jimp/js-png'
import { PDFiumLibrary } from '@hyzyla/pdfium/inline'
import { readFile } from 'fs/promises'

export type PdfImageFormat = 'png' | 'jpeg'

export type PdfRenderedImage = {
  page: number
  width: number
  height: number
  mediaType: 'image/png' | 'image/jpeg'
  base64: string
}

export type PdfTextResult = {
  pageCount: number
  pages: number[]
  text: string
  hasText: boolean
}

export function parsePdfPageSelection(
  spec: string | undefined,
  pageCount: number,
): number[] {
  if (pageCount <= 0) {
    throw new Error('PDF has no pages.')
  }

  const trimmed = spec?.trim()
  if (!trimmed || trimmed === 'all' || trimmed === '*') {
    return Array.from({ length: pageCount }, (_, index) => index + 1)
  }

  const selected: number[] = []
  const seen = new Set<number>()
  const addPage = (page: number): void => {
    if (!Number.isInteger(page) || page < 1 || page > pageCount) {
      throw new Error(
        `Page ${page} is out of range: PDF has ${pageCount} page${
          pageCount === 1 ? '' : 's'
        }.`,
      )
    }
    if (!seen.has(page)) {
      seen.add(page)
      selected.push(page)
    }
  }

  for (const rawToken of trimmed.split(',')) {
    const token = rawToken.trim()
    if (!token) {
      throw new Error(`Invalid pages selector "${spec}": empty range.`)
    }

    const single = /^(\d+)$/.exec(token)
    if (single) {
      addPage(Number(single[1]))
      continue
    }

    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start < 1 || end < 1) {
        throw new Error(`Invalid page range "${token}": pages are 1-indexed.`)
      }
      if (start > end) {
        throw new Error(
          `Invalid page range "${token}": start page must be <= end page.`,
        )
      }
      for (let page = start; page <= end; page++) {
        addPage(page)
      }
      continue
    }

    const openEnded = /^(\d+)\s*-$/.exec(token)
    if (openEnded) {
      const start = Number(openEnded[1])
      if (start < 1) {
        throw new Error(`Invalid page range "${token}": pages are 1-indexed.`)
      }
      if (start > pageCount) {
        addPage(start)
      }
      for (let page = start; page <= pageCount; page++) {
        addPage(page)
      }
      continue
    }

    const openStart = /^-\s*(\d+)$/.exec(token)
    if (openStart) {
      const end = Number(openStart[1])
      if (end < 1) {
        throw new Error(`Invalid page range "${token}": pages are 1-indexed.`)
      }
      for (let page = 1; page <= end; page++) {
        addPage(page)
      }
      continue
    }

    throw new Error(
      `Invalid pages selector token "${token}". Use 1-indexed pages or ranges such as "3", "1-5", "8-", or "1-3,7".`,
    )
  }

  if (selected.length === 0) {
    throw new Error('No pages selected.')
  }
  return selected
}

async function withPdfDocument<T>(
  filePath: string,
  password: string | undefined,
  fn: (
    document: Awaited<ReturnType<PDFiumLibrary['loadDocument']>>,
  ) => T | Promise<T>,
): Promise<T> {
  const library = await PDFiumLibrary.init({ disableBase64Warning: true })
  try {
    const bytes = new Uint8Array(await readFile(filePath))
    const document = await library.loadDocument(bytes, password)
    try {
      return await fn(document)
    } finally {
      document.destroy()
    }
  } finally {
    library.destroy()
  }
}

export async function getPDFPageCount(
  filePath: string,
): Promise<number | null> {
  try {
    return await withPdfDocument(filePath, undefined, document =>
      document.getPageCount(),
    )
  } catch {
    return null
  }
}

export async function extractPdfText(
  filePath: string,
  options?: { pages?: string; password?: string },
): Promise<PdfTextResult> {
  return withPdfDocument(filePath, options?.password, document => {
    const pageCount = document.getPageCount()
    const selected = parsePdfPageSelection(options?.pages, pageCount)
    const sections: string[] = []
    let hasText = false

    for (const pageNumber of selected) {
      const page = document.getPage(pageNumber - 1)
      try {
        const pageText = page
          .getText()
          .replace(/\r\n?/g, '\n')
          .replace(/\n+$/, '')
        if (pageText.trim().length > 0) {
          hasText = true
        }
        sections.push(
          `--- Page ${pageNumber} ---\n${
            pageText.length > 0
              ? pageText
              : '(no extractable text on this page)'
          }`,
        )
      } finally {
        page.close()
      }
    }

    const header = `PDF: ${filePath} (${pageCount} page${
      pageCount === 1 ? '' : 's'
    })`
    return {
      pageCount,
      pages: selected,
      text: `${header}\n\n${sections.join('\n\n')}`,
      hasText,
    }
  })
}

export async function renderPdfPages(
  filePath: string,
  options?: {
    pages?: string
    dpi?: number
    format?: PdfImageFormat
    password?: string
  },
): Promise<{
  pageCount: number
  pages: number[]
  dpi: number
  images: PdfRenderedImage[]
}> {
  const dpi = options?.dpi ?? 150
  if (!Number.isFinite(dpi) || dpi <= 0) {
    throw new Error('dpi must be a positive number.')
  }
  const format = options?.format ?? 'png'
  const scale = dpi / 72

  return withPdfDocument(filePath, options?.password, async document => {
    const pageCount = document.getPageCount()
    const selected = parsePdfPageSelection(options?.pages, pageCount)
    const Jimp = createJimp({ formats: [png, jpeg], plugins: [] })
    const images: PdfRenderedImage[] = []

    for (const pageNumber of selected) {
      const page = document.getPage(pageNumber - 1)
      try {
        const rendered = await page.render({
          scale,
          colorSpace: 'RGBA',
          render: async ({ data, width, height }) => {
            const image = Jimp.fromBitmap({
              data: Buffer.from(data),
              width,
              height,
            })
            const encoded =
              format === 'jpeg'
                ? await image.getBuffer('image/jpeg', { quality: 90 })
                : await image.getBuffer('image/png')
            return Uint8Array.from(encoded)
          },
        })
        images.push({
          page: pageNumber,
          width: rendered.width,
          height: rendered.height,
          mediaType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
          base64: Buffer.from(rendered.data).toString('base64'),
        })
      } finally {
        page.close()
      }
    }

    return { pageCount, pages: selected, dpi, images }
  })
}
