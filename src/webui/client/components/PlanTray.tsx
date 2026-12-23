import { useState } from 'react'
import type {
  WebPermissionMode,
  WebPermissionRequest,
} from '../../protocol/attachSchemas.js'
import { MarkdownBody } from './Markdown.js'
import { approvalInput, getPlanText } from '../planTrayModel.js'

export { approvalInput } from '../planTrayModel.js'

/**
 * The browser surface for ExitPlanMode.
 *
 * `plan` is already on the request: `normalizeToolInput` injects it from disk
 * as the assistant message arrives, which is well before any permission check.
 *
 * The terminal's clear-context choices are deliberately absent. Those work by
 * rejecting the tool call and starting a fresh query from the REPL, which a
 * headless session has no counterpart for.
 */

export function PlanTray({
  request,
  queued,
  onApprove,
  onKeepPlanning,
}: {
  request: WebPermissionRequest
  queued: number
  /**
   * The mode is sent as its own request before the allow, because an allow
   * cannot carry a permission update. That ordering matches the terminal,
   * where the mode is applied before the tool runs.
   */
  onApprove(mode: WebPermissionMode): void
  onKeepPlanning(feedback: string): void
}): React.ReactElement {
  const [feedback, setFeedback] = useState('')
  const plan = getPlanText(request.input)

  return (
    <section className="tray" role="alertdialog" aria-label="Plan approval">
      <header className="tray__head">
        <span className="tray__tool">plan</span>
        {queued > 1 ? (
          <span className="tray__queued">+{queued - 1} waiting</span>
        ) : null}
      </header>

      {plan ? (
        <div className="tray__plan md">
          {/* renderMarkdown sanitizes, and the session is the only writer, but
              every transcript string is treated as untrusted regardless. */}
          <MarkdownBody text={plan} />
        </div>
      ) : (
        <p className="tray__desc">No plan was recorded. Approve to proceed.</p>
      )}

      <textarea
        className="tray__feedback"
        placeholder="Optional: what to change (sent when you keep planning)"
        value={feedback}
        onChange={event => setFeedback(event.target.value)}
        rows={2}
      />

      <div className="tray__actions tray__actions--stacked">
        <button
          type="button"
          className="btn btn--allow"
          onClick={() => onApprove('acceptEdits')}
        >
          approve, auto-accept edits
        </button>
        <button
          type="button"
          className="btn btn--allow"
          onClick={() => onApprove('default')}
        >
          approve, ask before each edit
        </button>
        <button
          type="button"
          className="btn btn--deny"
          onClick={() => onKeepPlanning(feedback)}
        >
          keep planning
        </button>
      </div>
    </section>
  )
}
