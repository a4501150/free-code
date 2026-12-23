export const READ_PDF_TOOL_NAME = 'ReadPDF'

export const DESCRIPTION =
  'Read a PDF file as extracted text or rendered page images.'

export function getReadPdfToolPrompt(): string {
  return `Read a PDF file from the local filesystem.

Usage:
- This tool reads PDF files only. Use the Read tool for text files, source code, images, and notebooks.
- By default it extracts text from every page (mode: "text").
- Pass \`pages\` to select pages (1-indexed), for example "1-5,8" or "3-"; omit \`pages\` to read the whole document.
- Set mode: "images" to render the selected pages as images instead of extracting text. This is useful for scanned or image-only PDFs, figures, charts, and layout-sensitive pages. Use \`dpi\` (default 150) and \`format\` ("png" default, or "jpeg") as needed.
- For an encrypted PDF, pass \`password\`.
- Choose the pages, mode, dpi, and format that fit the task.`
}
