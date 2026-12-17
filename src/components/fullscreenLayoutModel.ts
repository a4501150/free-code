import { fileURLToPath } from 'url'
import { openBrowser, openPath } from '../utils/browser.js'

export function handleHyperlinkClick(url: string): void {
  // Most OSC 8 links emitted by Claude Code are file:// URLs from
  // FilePathLink (FileEdit/FileWrite/FileRead tool output). openBrowser
  // rejects non-http(s) protocols — route file: to openPath instead.
  if (url.startsWith('file:')) {
    try {
      void openPath(fileURLToPath(url))
    } catch {
      // Malformed file: URLs (e.g. file://host/path from plain-text
      // detection) cause fileURLToPath to throw — ignore silently.
    }
  } else {
    void openBrowser(url)
  }
}
