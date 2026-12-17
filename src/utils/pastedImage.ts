import type { PastedContent } from './config.js'
import type { ImageDimensions } from './imageResizer.js'
import { cacheImagePath, storeImage } from './imageStore.js'

export function createPastedImageContent({
  id,
  base64Image,
  mediaType,
  filename,
  dimensions,
}: {
  id: number
  base64Image: string
  mediaType?: string
  filename?: string
  dimensions?: ImageDimensions
}): PastedContent {
  return {
    id,
    type: 'image',
    content: base64Image,
    mediaType: mediaType || 'image/png',
    filename: filename || 'Pasted image',
    dimensions,
  }
}

export function persistPastedImageContent(content: PastedContent): void {
  cacheImagePath(content)
  void storeImage(content)
}

export function filterImageAttachments(
  contents: Record<number, PastedContent>,
): PastedContent[] {
  return Object.values(contents).filter(c => c.type === 'image')
}
