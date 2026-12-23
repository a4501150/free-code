import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SessionListEntry } from '../../../sessiond/sessionList.js'
import type {
  WebPermissionDecision,
  WebPermissionRequest,
  WebTaskSummary,
} from '../../protocol/attachSchemas.js'
import { useGateway } from '../hooks/useGateway.js'
import { useSessions } from '../hooks/useSessions.js'
import { createViewStore, useViewStore } from '../store.js'
import { readActiveSessionId, writeActiveSessionId } from '../sessionMemory.js'
import { type SubmitImage } from '../composerModel.js'
import {
  attachGateway,
  detachGateway,
  requestMessageTask,
  requestTaskImage,
  requestTaskOutput,
  requestTaskTranscript,
  sendInterrupt,
  sendKillTask,
  sendPermissionDecision,
  sendPermissionMode,
  sendSetModel,
  sendSubmit,
  sendTaskInput,
  sendTaskResize,
  subscribeTask,
  unsubscribeTask,
} from '../gatewayActions.js'
import {
  applyTaskOutputEvent,
  chooseFollowTarget,
  collectKnownPaths,
  findFreshInteractiveTask,
  getInteractiveTaskIds,
  getPermissionTrayKind,
  getTaskViewerLabel,
  getTaskViewKind,
  pickAssistantSession,
  redirectAfterRestart,
  resolveDefaultCwd,
} from '../shellModel.js'
import { Composer } from './Composer.js'
import { InstrumentSheet } from './InstrumentSheet.js'
import { Instruments } from './Instruments.js'
import { PermissionTray } from './PermissionTray.js'
import { approvalInput, PlanTray } from './PlanTray.js'
import { QuestionTray } from './QuestionTray.js'
import { MenuDrawer } from './MenuDrawer.js'
import { TopBar } from './TopBar.js'
import { TaskOutputView, type ShellOutputState } from './TaskOutputView.js'
import { TerminalView } from './TerminalView.js'
import { Transcript } from './Transcript.js'

export { chooseFollowTarget, redirectAfterRestart } from '../shellModel.js'
export type { FollowChoice } from '../shellModel.js'

export function Shell({ csrf }: { csrf: string }): React.ReactElement {
  const [activeKey, setActiveKey] = useState<string | null>(null)
  // Read once, before any poll can move the list under it, so the mount and
  // every later render start from the same memory.
  const [rememberedSessionId] = useState(() => readActiveSessionId())
  // Held beside the process key, because the browser follows the session and a
  // session outlives the process that happens to serve it. Seeding it with the
  // remembered id puts the follow effect to work on the first render.
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    rememberedSessionId,
  )
  // True while the only claim on the selection is the remembered id. The
  // assistant auto-select stands down until it either materialises or gives
  // up, and the follow effect stops waiting once a loaded list rules it out.
  const resumePending = useRef(rememberedSessionId !== null)
  const [railOpen, setRailOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [followSignal, setFollowSignal] = useState(0)
  const [restartInfo, setRestartInfo] = useState<{
    publicUrl: string | null
    localUrl: string | null
  } | null>(null)

  const store = useMemo(() => createViewStore(), [])
  const view = useViewStore(store)

  // Subagent transcripts are watched through the same socket but land in their
  // own store, so the main transcript keeps accumulating underneath a viewer.
  const viewerStore = useMemo(() => createViewStore(), [])
  const viewerView = useViewStore(viewerStore)
  const [viewedTaskId, setViewedTaskId] = useState<string | null>(null)
  const viewedTaskIdRef = useRef<string | null>(null)
  viewedTaskIdRef.current = viewedTaskId
  // Which viewer is open: an agent's transcript or a shell/monitor's output.
  const [viewedTaskKind, setViewedTaskKind] = useState<
    'agent' | 'output' | null
  >(null)
  const [shellView, setShellView] = useState<ShellOutputState | null>(null)
  // Last message_task failure, shown in the viewer banner until the next
  // successful send or view switch.
  const [viewerError, setViewerError] = useState<string | null>(null)
  // The task list as of the last render, so `openTask` can classify the task
  // without re-subscribing to the store on every callback rebuild.
  const tasksRef = useRef<WebTaskSummary[]>([])
  tasksRef.current = view.tasks
  // Highest event seq seen, so a seeded viewer compares against the same
  // watermark as the store it mirrors.
  const seqRef = useRef(0)

  // Process keys that are known dead. The session list is a poll behind, so
  // without this the follow below re-attaches to the very process that just
  // ended and lands on an `attach_failed` with no snapshot to show for it.
  const goneKeys = useRef(new Set<string>())

  // Declared before the socket, because the process-gone handler refreshes the
  // list to find whoever serves the session now.
  const sessions = useSessions(csrf)

  const gateway = useGateway({
    csrf,
    onEvent: (seq, event) => {
      seqRef.current = seq
      // A task's transcript patch goes only to the viewer watching it; the
      // main store would otherwise mix a subagent into the main stream.
      if (event.kind === 'task_transcript') {
        if (event.taskId === viewedTaskIdRef.current) {
          viewerStore.apply(seq, { kind: 'transcript', patch: event.patch })
        }
        return
      }
      if (event.kind === 'task_output') {
        // Output appends go to the shell viewer's own state; the main store
        // only needs the watermark, which `seqRef` already carries.
        if (event.taskId === viewedTaskIdRef.current) {
          setShellView(prev =>
            applyTaskOutputEvent(prev, event.append, event.done),
          )
        }
        return
      }
      store.apply(seq, event)
    },
    onProcessGone: info => {
      goneKeys.current.add(info.processKey)
      // A close for a process the user already left must not disturb the one
      // they are watching now.
      if (info.processKey !== activeKey) return
      detachGateway(gateway)
      setActiveKey(null)
      setActiveSessionId(info.sessionId)
      store.reset()
      setViewedTaskId(null)
      viewerStore.reset()
      void sessions.refresh()
    },
    onAttachFailed: () => {
      // No snapshot is coming, so leaving the key set would strand the view on
      // an empty transcript with a composer that cannot send.
      if (!activeKey) return
      goneKeys.current.add(activeKey)
      detachGateway(gateway)
      setActiveKey(null)
      store.reset()
      setViewedTaskId(null)
      viewerStore.reset()
      void sessions.refresh()
    },
    onRestartReady: info => {
      setRestartInfo(info)
      redirectAfterRestart(info, window.location)
    },
  })

  /**
   * Open a task in the main pane. Agents seed a transcript snapshot; shells
   * and monitors seed the tail of their output file. Either way the seed is
   * a request answered before the `subscribe_task` goes out, so no delta can
   * arrive against an unseeded view, and the subscribe carries the seed's
   * end offset so live appends continue exactly where the seed left off.
   */
  const openTask = useCallback(
    async (taskId: string) => {
      if (viewedTaskIdRef.current === taskId) return
      if (viewedTaskIdRef.current) {
        unsubscribeTask(gateway, viewedTaskIdRef.current)
      }
      viewerStore.reset()
      setViewerError(null)
      const summary = tasksRef.current.find(task => task.id === taskId)
      const kind = getTaskViewKind(summary)
      setViewedTaskId(taskId)
      setViewedTaskKind(kind)
      if (kind === 'output') {
        // Interactive tasks replay through a terminal emulator: they seed
        // by subscribing from byte 0 instead of reading a text tail, so the
        // emulator receives the complete raw stream (no "[NKB omitted]"
        // prefix) and task_input can drive the still-running PTY.
        setShellView({ text: '', done: false, gone: false, loading: true })
        if (summary?.interactive) {
          subscribeTask(gateway, taskId, 0)
          return
        }
        const seed = await requestTaskOutput(gateway, taskId)
        // The user may have left (or switched) while the read was in flight.
        if (viewedTaskIdRef.current !== taskId) return
        if (seed) {
          setShellView({
            text: seed.content,
            done: seed.done,
            gone: false,
            loading: false,
          })
          // A terminal task's file is complete: no stream to open. Resume
          // from the end of the seed, so appends carry only new bytes.
          if (!seed.done) subscribeTask(gateway, taskId, seed.bytesTotal)
        } else {
          // Gone from the session between list and read — say so plainly.
          setShellView({ text: '', done: true, gone: true, loading: false })
        }
        return
      }
      setShellView(null)
      const transcript = await requestTaskTranscript(gateway, taskId)
      // The user may have left (or switched) while the read was in flight.
      if (viewedTaskIdRef.current !== taskId) return
      if (transcript) {
        const { items } = transcript
        viewerStore.apply(seqRef.current, {
          kind: 'transcript',
          patch: {
            type: 'replace',
            snapshot: { items, order: items.map(item => item.id) },
          },
        })
      }
      subscribeTask(gateway, taskId)
    },
    [gateway, viewerStore],
  )

  /**
   * A `!` command run while attached lands in the task list as an
   * interactive task; the terminal is the response to what the user just
   * typed, so it opens itself. Tasks already interactive at attach time are
   * baselined instead — a reconnect or attaching to a session someone else
   * drives must not hijack the view on every poll.
   */
  const seenInteractive = useRef<Set<string> | null>(null)
  useEffect(() => {
    const interactiveIds = getInteractiveTaskIds(view.tasks)
    if (!seenInteractive.current) {
      seenInteractive.current = new Set(interactiveIds)
      return
    }
    const freshId = findFreshInteractiveTask(
      view.tasks,
      seenInteractive.current,
    )
    for (const taskId of interactiveIds) seenInteractive.current.add(taskId)
    if (freshId) void openTask(freshId)
  }, [view.tasks, openTask])

  const closeTask = useCallback(() => {
    const taskId = viewedTaskIdRef.current
    if (taskId) unsubscribeTask(gateway, taskId)
    setViewedTaskId(null)
    setViewedTaskKind(null)
    setShellView(null)
    setViewerError(null)
    viewerStore.reset()
  }, [gateway, viewerStore])

  // The gateway's assistant chat is the main chat: open it on first load,
  // before the user has picked anything. The ref makes it a one-shot — after
  // the user navigates anywhere, later polls must not steal the view back. A
  // remembered session outranks it, so the ref starts armed when there is one;
  // it is also declared early because clearing a gone session may re-arm it.
  const autoSelected = useRef(rememberedSessionId !== null)

  const attachTo = useCallback(
    (processKey: string, sessionId: string) => {
      store.reset()
      closeTask()
      // Re-baseline against whoever serves the session now: what was
      // already interactive under the old process is not "new".
      seenInteractive.current = null
      setActiveKey(processKey)
      setActiveSessionId(sessionId)
      // Whatever produced the key — a click, a create, a resumed selection —
      // this is now the session the browser is looking at.
      writeActiveSessionId(sessionId)
      resumePending.current = false
      attachGateway(gateway, processKey)
    },
    [gateway, store, closeTask],
  )

  /**
   * Drop the selection and forget it, so a refresh does not retry a session
   * that has gone. If the thing being dropped was the remembered one, the
   * assistant auto-select is unblocked and gets the view as if no memory had
   * existed.
   */
  const clearActiveSession = useCallback(() => {
    writeActiveSessionId(null)
    if (resumePending.current) {
      resumePending.current = false
      autoSelected.current = false
    }
    setActiveSessionId(null)
  }, [])

  const adopt = useCallback(
    (processKey: string, sessionId: string) => {
      attachTo(processKey, sessionId)
      setRailOpen(false)
    },
    [attachTo],
  )

  const select = useCallback(
    (entry: SessionListEntry) => {
      if (!entry.processKey) return
      adopt(entry.processKey, entry.sessionId)
      autoSelected.current = true
    },
    [adopt],
  )

  useEffect(() => {
    if (autoSelected.current) return
    if (activeKey !== null || activeSessionId !== null) return
    const assistant = pickAssistantSession(sessions.entries)
    if (!assistant?.processKey) return
    autoSelected.current = true
    adopt(assistant.processKey, assistant.sessionId)
  }, [sessions.entries, activeKey, activeSessionId, adopt])

  const create = useCallback(
    async (cwd: string): Promise<string | null> => {
      const result = await sessions.create(cwd)
      if (!result.ok) return result.error
      // Attach straight away: the user asked for a session, not a list entry.
      adopt(result.processKey, result.sessionId)
      return null
    },
    [adopt, sessions],
  )

  const resume = useCallback(
    async (sessionId: string): Promise<string | null> => {
      const result = await sessions.resume(sessionId)
      if (!result.ok) return result.error
      adopt(result.processKey, result.sessionId)
      return null
    },
    [adopt, sessions],
  )

  const stop = useCallback(
    async (pid: number): Promise<string | null> => {
      const result = await sessions.stop(pid)
      return result.ok ? null : result.error
    },
    [sessions],
  )

  // The session is known but no process serves it yet, which is what a takeover
  // or a restart looks like from here. Attach to whoever picks it up.
  const following = activeSessionId !== null && activeKey === null
  useEffect(() => {
    if (!following || activeSessionId === null) return
    const choice = chooseFollowTarget(
      sessions.entries,
      activeSessionId,
      goneKeys.current,
    )
    if (choice.kind === 'attach') attachTo(choice.processKey, choice.sessionId)
    else if (choice.kind === 'give-up') clearActiveSession()
    else if (resumePending.current && sessions.entries.length > 0) {
      // Woken from memory, but a loaded list has no row for it at all: the
      // session is gone, not merely between processes. Stop waiting and hand
      // the view to the assistant auto-select.
      clearActiveSession()
    }
  }, [
    following,
    sessions.entries,
    activeSessionId,
    attachTo,
    clearActiveSession,
  ])

  // Escape closes the drawer, which is the only way out on a phone that has no
  // keyboard showing and no room for a backdrop tap.
  useEffect(() => {
    if (!railOpen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setRailOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [railOpen])

  useEffect(() => {
    if (!viewedTaskId) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeTask()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewedTaskId, closeTask])

  // Paths the session has touched, which is what @ mentions can offer without
  // giving the browser filesystem access.
  const knownPaths = useMemo(() => collectKnownPaths(view.items), [view.items])

  // Image bytes never ride the transcript, so a reader who wants to see one
  // asks the session for it.
  const fetchImage = useCallback(
    (itemId: string) => requestTaskImage(gateway, itemId),
    [gateway],
  )

  const meta = view.meta
  const viewedTask = viewedTaskId
    ? view.tasks.find(task => task.id === viewedTaskId)
    : undefined
  const viewedTaskLabel = getTaskViewerLabel(viewedTask, viewedTaskId)
  const busy = meta?.state === 'running'
  const pending = view.permissions[0]
  const viewerState: ShellOutputState = shellView ?? {
    text: '',
    done: false,
    gone: false,
    loading: false,
  }
  const killTask = (taskId: string): void => sendKillTask(gateway, taskId)
  // The gateway names its host's home for exactly this: the browser cannot
  // browse the filesystem, and home is where a new session should start. The
  // old fallbacks remain for a gateway that does not report it.
  const defaultCwd = resolveDefaultCwd(
    sessions.home,
    meta?.cwd,
    sessions.entries,
  )

  // An attached process can switch session on its own, through `/resume` or
  // `/clear`. Follow the session it serves now, not the one that was clicked.
  const metaSessionId = meta?.sessionId
  useEffect(() => {
    if (!metaSessionId) return
    setActiveSessionId(metaSessionId)
    // The memory tracks the session actually being served, not the one that
    // was clicked, so a `/clear` followed by a refresh lands on the new id.
    writeActiveSessionId(metaSessionId)
  }, [metaSessionId])

  // A permission request is the one thing that must not be missed on a phone,
  // and the sheet sits between it and the composer.
  const hasPending = Boolean(pending)
  useEffect(() => {
    if (hasPending) setSheetOpen(false)
  }, [hasPending])

  function decide(requestId: string, decision: WebPermissionDecision): void {
    sendPermissionDecision(gateway, requestId, decision)
  }

  function submitComposer(
    text: string,
    delivery: 'next' | 'interrupt',
    images: SubmitImage[],
  ): void {
    if (viewedTaskKind === 'agent' && viewedTaskIdRef.current) {
      // Over a subagent transcript the composer addresses the subagent
      // (SendMessage semantics: queued while it runs, auto-resumed when
      // stopped). Slash commands and images do not apply to that channel.
      const taskId = viewedTaskIdRef.current
      void (async () => {
        if (!taskId) return
        const outcome = await requestMessageTask(gateway, taskId, text)
        // The user may have switched views while it was in flight.
        if (viewedTaskIdRef.current !== taskId) return
        setViewerError(outcome.ok ? null : outcome.error)
      })()
      setFollowSignal(n => n + 1)
      return
    }
    sendSubmit(gateway, {
      content: text,
      delivery,
      images,
      sessionEpoch: meta?.sessionEpoch ?? 0,
    })
    setFollowSignal(n => n + 1)
  }

  /**
   * Two tools cannot be answered yes or no. Both always ask, and the terminal
   * answers them by allowing with an enriched input, so each needs a surface
   * that can produce that input.
   */
  function renderTray(request: WebPermissionRequest): React.ReactElement {
    const queued = view.permissions.length
    const trayKind = getPermissionTrayKind(request.toolName)

    if (trayKind === 'question') {
      return (
        <QuestionTray
          request={request}
          queued={queued}
          onAnswer={updatedInput =>
            decide(request.requestId, { behavior: 'allow', updatedInput })
          }
          onCancel={() =>
            decide(request.requestId, {
              behavior: 'deny',
              message: 'User declined to answer questions',
            })
          }
        />
      )
    }

    if (trayKind === 'plan') {
      return (
        <PlanTray
          request={request}
          queued={queued}
          onApprove={mode => {
            // Ordered, not raced: one socket delivers these in sequence, so
            // the mode is in place before the tool runs. An allow cannot
            // carry a permission update, which is how the terminal does it.
            sendPermissionMode(gateway, mode)
            decide(request.requestId, {
              behavior: 'allow',
              updatedInput: approvalInput(request.input),
            })
          }}
          onKeepPlanning={feedback =>
            decide(request.requestId, {
              behavior: 'deny',
              message: feedback || 'Keep planning',
            })
          }
        />
      )
    }

    return (
      <PermissionTray
        request={request}
        queued={queued}
        onAllow={persist =>
          decide(request.requestId, { behavior: 'allow', persist })
        }
        onDeny={message =>
          decide(request.requestId, {
            behavior: 'deny',
            message: message || undefined,
          })
        }
      />
    )
  }

  return (
    <div className={`shell ${railOpen ? 'is-rail-open' : ''}`}>
      <TopBar
        meta={meta}
        connected={gateway.connected}
        railOpen={railOpen}
        onToggleRail={() => setRailOpen(open => !open)}
      />

      <MenuDrawer
        sessions={sessions.entries}
        activeKey={activeKey}
        activeState={meta?.state}
        defaultCwd={defaultCwd}
        csrf={csrf}
        restartInfo={restartInfo}
        onSelect={select}
        onCreate={create}
        onResume={resume}
        onStop={stop}
        onClose={() => setRailOpen(false)}
      />

      {/* Only rendered when open, so it can never swallow a tap on the desktop
          layout where the rail is pinned. */}
      {railOpen ? (
        <button
          type="button"
          className="scrim"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setRailOpen(false)}
        />
      ) : null}

      <main className="main">
        {activeKey && viewedTaskId ? (
          <div className="viewer__banner">
            <button type="button" className="viewer__back" onClick={closeTask}>
              ← session
            </button>
            <span className="viewer__label">
              {viewedTaskKind === 'output' ? 'task' : 'subagent'}:{' '}
              {viewedTaskLabel}
              {viewedTaskKind === 'agent' ? (
                <span className="viewer__hint">
                  {' '}
                  · replies go to this agent
                </span>
              ) : null}
            </span>
            {viewerError ? (
              <span className="viewer__error">{viewerError}</span>
            ) : null}
          </div>
        ) : null}
        {activeKey ? (
          viewedTaskId ? (
            viewedTaskKind === 'output' ? (
              viewedTask?.interactive ? (
                <TerminalView
                  taskId={viewedTaskId}
                  task={viewedTask}
                  state={viewerState}
                  onInput={data => sendTaskInput(gateway, viewedTaskId, data)}
                  onResize={(cols, rows) =>
                    sendTaskResize(gateway, viewedTaskId, cols, rows)
                  }
                  onKillTask={killTask}
                />
              ) : (
                <TaskOutputView
                  taskId={viewedTaskId}
                  task={viewedTask}
                  state={viewerState}
                  onKillTask={killTask}
                />
              )
            ) : (
              <Transcript
                items={viewerView.items}
                order={viewerView.order}
                pendingCommands={[]}
                followSignal={followSignal}
                onFetchImage={fetchImage}
                tasks={view.tasks}
                onOpenTask={taskId => void openTask(taskId)}
              />
            )
          ) : (
            <Transcript
              items={view.items}
              order={view.order}
              pendingCommands={view.pendingCommands}
              inProgressToolUseIds={view.meta?.inProgressToolUseIds}
              activity={view.meta?.activity}
              followSignal={followSignal}
              onFetchImage={fetchImage}
              tasks={view.tasks}
              onOpenTask={taskId => void openTask(taskId)}
            />
          )
        ) : (
          <div className="transcript transcript--empty">
            {following
              ? 'Reconnecting to the session…'
              : 'Pick a session to attach.'}
          </div>
        )}

        {pending ? renderTray(pending) : null}

        {/* Only while attached: with no session behind it the sheet is a
            handle over an empty panel. Before the composer in the DOM as well
            as above it on screen, so the tab order matches what the eye sees.
            Inside `main`, so nothing has to track the composer's changing
            height. */}
        {activeKey ? (
          <InstrumentSheet
            meta={meta}
            todos={view.todos}
            open={sheetOpen}
            onToggle={setSheetOpen}
          >
            <Instruments
              meta={meta}
              todos={view.todos}
              tasks={view.tasks}
              models={view.models}
              viewedTaskId={viewedTaskId ?? undefined}
              onSetMode={mode => sendPermissionMode(gateway, mode)}
              onSetModel={model => sendSetModel(gateway, model)}
              onViewTask={taskId => void openTask(taskId)}
              onKillTask={taskId => sendKillTask(gateway, taskId)}
            />
          </InstrumentSheet>
        ) : null}

        {/* A shell output viewer is a read surface with its own stop button;
            a composer there would look like it addresses the task while the
            text actually goes to the main session. */}
        {activeKey && viewedTaskKind !== 'output' ? (
          <Composer
            busy={busy}
            knownPaths={knownPaths}
            commands={viewedTaskId ? [] : view.commands}
            onSubmit={submitComposer}
            onInterrupt={() => sendInterrupt(gateway)}
          />
        ) : null}
      </main>
    </div>
  )
}
