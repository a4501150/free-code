import { stringWidth } from '../../ink/stringWidth.js'
import { truncateToWidthNoEllipsis as truncateToWidth } from '../../utils/truncate.js'

const DIM = '\x1b[2m'
const RESET = '\x1b[0m'

/** `╭─ label ───╮` / `╰─ label ───╯` — border row with an embedded label. */
function labeledBorder(
  left: string,
  label: string,
  right: string,
  width: number,
): string {
  const innerWidth = width - 2
  const lab = truncateToWidth(label, Math.max(1, innerWidth - 3))
  const dashes = Math.max(1, innerWidth - 3 - stringWidth(lab))
  return `${DIM}${left}─ ${lab} ${'─'.repeat(dashes)}${right}${RESET}`
}

/**
 * The boxed frame around a PTY panel's screen lines — shared by the live
 * interactive panel (InteractiveBashProgress) and the frozen read-only box
 * the finished run leaves in the transcript (UserBashInputMessage), so both
 * draw identical borders.
 */
export function ptyPanelFrame(opts: {
  /** Interior grid width; the frame is `cols + 2` wide. */
  cols: number
  /** Screen lines, ANSI-styled, at most `cols` display columns each. */
  lines: string[]
  topLabel: string
  bottomLabel: string
}): string[] {
  const panelWidth = opts.cols + 2
  return [
    labeledBorder('╭', opts.topLabel, '╮', panelWidth),
    ...opts.lines.map(line => {
      // Rows are serialized trimmed; pad to full width so the right
      // border stays aligned.
      const pad = Math.max(0, opts.cols - stringWidth(line))
      return `${DIM}│${RESET}${line}${' '.repeat(pad)}${DIM}│${RESET}`
    }),
    labeledBorder('╰', opts.bottomLabel, '╯', panelWidth),
  ]
}
