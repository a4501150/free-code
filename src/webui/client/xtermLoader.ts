/**
 * xterm.js is lazy-loaded from pinned jsdelivr URLs (same trust boundary and
 * CSP allowance as KaTeX/mermaid; a static import would blow the embedded
 * bundle budget).
 *
 * Full literal URLs (not template literals) and typed `string` (not a
 * literal) so the bundler keeps `import()` as a runtime fetch instead of
 * inlining the module — and the built artifact contains the complete
 * pinned URLs the bundle guard asserts (mathRender.ts precedent).
 */
const XTERM_MODULE_URL: string =
  'https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/+esm'
const XTERM_FIT_MODULE_URL: string =
  'https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/+esm'
const XTERM_CSS_URL: string =
  'https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css'

export type AnyTerminal = {
  write(data: string): void
  dispose(): void
  focus(): void
  onData(cb: (data: string) => void): void
  onResize(cb: (e: { cols: number; rows: number }) => void): void
  loadAddon(addon: unknown): void
  open(el: HTMLElement): void
}

export type FitAddonLike = { fit(): void }

export type XtermModules = {
  Terminal: new (opts: unknown) => AnyTerminal
  FitAddon: new () => FitAddonLike
}

let cssInjected = false
export function ensureXtermCss(): void {
  if (cssInjected || document.querySelector(`link[href="${XTERM_CSS_URL}"]`)) {
    cssInjected = true
    return
  }
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = XTERM_CSS_URL
  document.head.appendChild(link)
  cssInjected = true
}

export async function loadXtermModules(): Promise<XtermModules> {
  const [{ Terminal }, { FitAddon }] = (await Promise.all([
    import(XTERM_MODULE_URL),
    import(XTERM_FIT_MODULE_URL),
  ])) as [
    { Terminal: new (opts: unknown) => AnyTerminal },
    { FitAddon: new () => FitAddonLike },
  ]
  return { Terminal, FitAddon }
}
