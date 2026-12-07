import type { DomainUserContentBlock } from '../types/domain.ts'
import type { CommandBase } from '../types/command.ts'
import type { Message } from '../types/message.ts'
import type {
  WebPendingCommand,
  WebPermissionMode,
  WebSessionActivity,
  WebSessionState,
  WebSubmitImage,
  WebTaskSummary,
  WebTodo,
  WebSlashCommand,
} from '../webui/protocol/attachSchemas.ts'
import type { TaskTranscriptMessages } from './taskSummaries.ts'

/**
 * The seam between the attach socket and the process that owns the session.
 *
 * The interactive REPL and the headless loop register different
 * implementations, so the socket protocol and everything the gateway and
 * browser see stay identical across both process kinds.
 */
export type AttachRuntime = {
  /** The authoritative transcript. Called synchronously; must not copy lazily. */
  getMessages(): readonly Message[]
  getState(): WebSessionState
  /** The phase of a streaming turn. Undefined when nothing is streaming. */
  getActivity(): WebSessionActivity | undefined
  getIsCompacting(): boolean
  getModel(): string | undefined
  getPermissionMode(): string | undefined
  getTodos(): WebTodo[]
  getCommands(): WebSlashCommand[]
  /**
   * The raw command registry, for the wire catalog a viewer's palette
   * renders (aliases, arg hints, Enter-runs-in-place). Optional: the
   * headless loop has no registry and the snapshot falls back to the
   * flat `commands` list.
   */
  getCatalogCommands?(): CommandBase[]
  getPendingCommands(): WebPendingCommand[]
  getInProgressToolUseIds(): ReadonlySet<string>

  /** Background tasks (subagents, shells, monitors, dreams) as summaries. */
  getTasks(): WebTaskSummary[]
  /**
   * The transcript behind one task, or null when it has none. Async because
   * an evicted agent's only copy is the sidechain JSONL on disk.
   */
  getTaskTranscript(taskId: string): Promise<TaskTranscriptMessages | null>
  /**
   * Stop a task through the terminal's kill path. Rejects with `StopTaskError`
   * (carrying a `code`) when the task cannot be stopped.
   */
  killTask(taskId: string): Promise<void>

  /**
   * Deliver a text message to a background subagent (SendMessage-style:
   * queued while it runs, auto-resumed from transcript when stopped). The
   * result carries the outcome text for the composer.
   */
  messageTask(
    taskId: string,
    content: string,
  ): Promise<{ ok: boolean; message: string }>

  /**
   * Queue a prompt. `interrupt` aborts the running turn and runs this next, as
   * one atomic queue operation rather than a cancel followed by a submit, which
   * would race.
   */
  submit(
    content: string,
    delivery: 'next' | 'interrupt',
    commandId: string,
    images?: readonly WebSubmitImage[],
  ): void

  /** Cancel the running turn without queueing anything. */
  interrupt(): void

  setPermissionMode(mode: WebPermissionMode): void
  setModel(model: string): void
}

/**
 * Builds what a submit puts on the queue.
 *
 * Images lead and the prompt text trails, which two readers depend on:
 * `processUserInputBase` takes the prompt string from the last block when it is
 * text, and `isSlashCommand` reads the first text block.
 *
 * Content blocks rather than the `pastedContents` sidecar, because
 * `executeUserInput` passes that sidecar only for the first command of a batch,
 * so a second queued image prompt would lose its images.
 */
/**
 * WebUI/SDK bash-mode parity: a plain string submit starting with `!` runs
 * locally like the TUI's bash input instead of reaching the model as text.
 * The TUI composer strips its own mode character before submission, so this
 * only fires for attach/SDK callers; block-array submits are never bash
 * input. A bare `!` is not a command — length must exceed the prefix.
 */
export function isBashModeSubmit(content: unknown): boolean {
  return (
    typeof content === 'string' && content.length > 1 && content.startsWith('!')
  )
}

export function buildSubmitValue(
  content: string,
  images: readonly WebSubmitImage[] | undefined,
): string | DomainUserContentBlock[] {
  if (!images?.length) return content
  const blocks: DomainUserContentBlock[] = images.map(image => ({
    type: 'image',
    source: { type: 'base64', media_type: image.mediaType, data: image.data },
  }))
  if (content) blocks.push({ type: 'text', text: content })
  return blocks
}
