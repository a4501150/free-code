import React, { type RefObject, useEffect, useRef } from 'react'
import { useNotifications } from '../context/notifications.js'
import {
  useCopyOnSelect,
  useSelectionBgColor,
} from '../hooks/useCopyOnSelect.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { useSelection } from '../ink/hooks/use-selection.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- Esc needs conditional propagation based on selection state
import { useInput } from '../ink.js'
import { useKeybindings } from '../keybindings/useKeybinding.js'
import {
  applyModalPagerAction,
  buildCopiedClipboardNotification,
  computeWheelStep,
  dragScrollDirection,
  initAndLogWheelAccel,
  initWheelAccel,
  jumpBy,
  modalPagerAction,
  readScrollSpeedBase,
  scrollDown,
  scrollUp,
  selectionFocusMoveForKey,
  shouldClearSelectionOnKey,
  type ModalPagerAction,
  type WheelAccelState,
} from './ScrollKeybindingHandlerModel.js'

export {
  applyModalPagerAction,
  computeWheelStep,
  dragScrollDirection,
  initWheelAccel,
  jumpBy,
  modalPagerAction,
  readScrollSpeedBase,
  scrollUp,
  selectionFocusMoveForKey,
  shouldClearSelectionOnKey,
}
export type { ModalPagerAction, WheelAccelState }

type Props = {
  scrollRef: RefObject<ScrollBoxHandle | null>
  isActive: boolean
  /** Called after every scroll action with the resulting sticky state and
   *  the handle (for reading scrollTop/scrollHeight post-scroll). */
  onScroll?: (sticky: boolean, handle: ScrollBoxHandle) => void
  /** Enables modal pager keys (g/G, ctrl+u/d/b/f). Only safe when there
   *  is no text input competing for those characters — i.e. transcript
   *  mode. Defaults to false. When true, G works regardless of editorMode
   *  and sticky state; ctrl+u/d/b/f don't conflict with kill-line/exit/
   *  task:background/kill-agents (none are mounted, or they mount after
   *  this component so stopImmediatePropagation wins). */
  isModal?: boolean
}

// Drag-to-scroll: when dragging past the viewport edge, scroll by this many
// rows every AUTOSCROLL_INTERVAL_MS. Mode 1002 mouse tracking only fires on
// cell change, so a timer is needed to continue scrolling while stationary.
const AUTOSCROLL_LINES = 2
const AUTOSCROLL_INTERVAL_MS = 50
// Hard cap on consecutive auto-scroll ticks. If the release event is lost
// (mouse released outside terminal window — some emulators don't capture the
// pointer and drop the release), isDragging stays true and the timer would
// run until a scroll boundary. Cap bounds the damage; any new drag motion
// event restarts the count via check()→start().
const AUTOSCROLL_MAX_TICKS = 200 // 10s @ 50ms

/**
 * Keyboard scroll navigation for the fullscreen layout's message scroll box.
 * PgUp/PgDn scroll by half-viewport. Mouse wheel scrolls by a few lines.
 * Scrolling breaks sticky mode; Ctrl+End re-enables it. Wheeling down at
 * the bottom also re-enables sticky so new content follows naturally.
 */
export function ScrollKeybindingHandler({
  scrollRef,
  isActive,
  onScroll,
  isModal = false,
}: Props): React.ReactNode {
  const selection = useSelection()
  const { addNotification } = useNotifications()
  // Lazy-inited on first wheel event so the XTVERSION probe (fired at
  // raw-mode-enable time) has resolved by then — initializing in useRef()
  // would read the scroll-speed base before the probe reply arrives over SSH.
  const wheelAccel = useRef<WheelAccelState | null>(null)

  function showCopiedToast(text: string): void {
    addNotification(buildCopiedClipboardNotification(text))
  }

  function copyAndToast(): void {
    const text = selection.copySelection()
    if (text) showCopiedToast(text)
  }

  // Translate selection to track a keyboard page jump. Selection coords are
  // screen-buffer-local; a scrollTo that moves content by N rows must also
  // shift anchor+focus by N so the highlight stays on the same text (native
  // terminal behavior: selection moves with content, clips at viewport
  // edges). Rows that scroll out of the viewport are captured into
  // scrolledOffAbove/Below before the scroll so getSelectedText still
  // returns the full text. Wheel scroll (scroll:lineUp/Down via scrollBy)
  // still clears — its async pendingScrollDelta drain means the actual
  // delta isn't known synchronously (follow-up).
  function translateSelectionForJump(s: ScrollBoxHandle, delta: number): void {
    const sel = selection.getState()
    if (!sel?.anchor || !sel.focus) return
    const top = s.getViewportTop()
    const bottom = top + s.getViewportHeight() - 1
    // Only translate if the selection is ON scrollbox content. Selections
    // in the footer/prompt/StickyPromptHeader are on static text — the
    // scroll doesn't move what's under them. Same guard as ink.tsx's
    // auto-follow translate.
    if (sel.anchor.row < top || sel.anchor.row > bottom) return
    // Cross-boundary: anchor in scrollbox, focus in footer/header. Mirror
    // ink.tsx's Flag-3 guard — fall through without shifting OR capturing.
    // The static endpoint pins the selection; shifting would teleport it
    // into scrollbox content.
    if (sel.focus.row < top || sel.focus.row > bottom) return
    const max = Math.max(0, s.getScrollHeight() - s.getViewportHeight())
    const cur = s.getScrollTop() + s.getPendingDelta()
    // Actual scroll distance after boundary clamp. jumpBy may call
    // scrollToBottom when target >= max but the view can't move past max,
    // so the selection shift is bounded here.
    const actual = Math.max(0, Math.min(max, cur + delta)) - cur
    if (actual === 0) return
    if (actual > 0) {
      // Scrolling down: content moves up. Rows at the TOP leave viewport.
      // Anchor+focus shift -actual so they track the content that moved up.
      selection.captureScrolledRows(top, top + actual - 1, 'above')
      selection.shiftSelection(-actual, top, bottom)
    } else {
      // Scrolling up: content moves down. Rows at the BOTTOM leave viewport.
      const a = -actual
      selection.captureScrolledRows(bottom - a + 1, bottom, 'below')
      selection.shiftSelection(a, top, bottom)
    }
  }

  useKeybindings(
    {
      'scroll:pageUp': () => {
        const s = scrollRef.current
        if (!s) return
        const d = -Math.max(1, Math.floor(s.getViewportHeight() / 2))
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
      'scroll:pageDown': () => {
        const s = scrollRef.current
        if (!s) return
        const d = Math.max(1, Math.floor(s.getViewportHeight() / 2))
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
      'scroll:lineUp': () => {
        // Wheel: scrollBy accumulates into pendingScrollDelta, drained async
        // by the renderer. captureScrolledRows can't read the outgoing rows
        // before they leave (drain is non-deterministic). Clear for now.
        selection.clearSelection()
        const s = scrollRef.current
        // Return false (not consumed) when the ScrollBox content fits —
        // scroll would be a no-op. Lets a child component's handler take
        // the wheel event instead (e.g. Settings Config's list navigation
        // inside the centered Modal, where the paginated slice always fits).
        if (!s || s.getScrollHeight() <= s.getViewportHeight()) return false
        wheelAccel.current ??= initAndLogWheelAccel()
        scrollUp(s, computeWheelStep(wheelAccel.current, -1, performance.now()))
        onScroll?.(false, s)
      },
      'scroll:lineDown': () => {
        selection.clearSelection()
        const s = scrollRef.current
        if (!s || s.getScrollHeight() <= s.getViewportHeight()) return false
        wheelAccel.current ??= initAndLogWheelAccel()
        const step = computeWheelStep(wheelAccel.current, 1, performance.now())
        const reachedBottom = scrollDown(s, step)
        onScroll?.(reachedBottom, s)
      },
      'scroll:top': () => {
        const s = scrollRef.current
        if (!s) return
        translateSelectionForJump(s, -(s.getScrollTop() + s.getPendingDelta()))
        s.scrollTo(0)
        onScroll?.(false, s)
      },
      'scroll:bottom': () => {
        const s = scrollRef.current
        if (!s) return
        const max = Math.max(0, s.getScrollHeight() - s.getViewportHeight())
        translateSelectionForJump(
          s,
          max - (s.getScrollTop() + s.getPendingDelta()),
        )
        // scrollTo(max) eager-writes scrollTop so the render-phase sticky
        // follow computes followDelta=0. Without this, scrollToBottom()
        // alone leaves scrollTop stale → followDelta=max-stale →
        // shiftSelectionForFollow applies the SAME shift we already did
        // above, 2× offset. scrollToBottom() then re-enables sticky.
        s.scrollTo(max)
        s.scrollToBottom()
        onScroll?.(true, s)
      },
      'selection:copy': copyAndToast,
    },
    { context: 'Scroll', isActive },
  )

  // scroll:halfPage*/fullPage* have no default key bindings — ctrl+u/d/b/f
  // all have real owners in normal mode (kill-line/exit/task:background/
  // kill-agents). Transcript mode gets them via the isModal raw useInput
  // below. These handlers stay for custom rebinds only.
  useKeybindings(
    {
      'scroll:halfPageUp': () => {
        const s = scrollRef.current
        if (!s) return
        const d = -Math.max(1, Math.floor(s.getViewportHeight() / 2))
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
      'scroll:halfPageDown': () => {
        const s = scrollRef.current
        if (!s) return
        const d = Math.max(1, Math.floor(s.getViewportHeight() / 2))
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
      'scroll:fullPageUp': () => {
        const s = scrollRef.current
        if (!s) return
        const d = -Math.max(1, s.getViewportHeight())
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
      'scroll:fullPageDown': () => {
        const s = scrollRef.current
        if (!s) return
        const d = Math.max(1, s.getViewportHeight())
        translateSelectionForJump(s, d)
        const sticky = jumpBy(s, d)
        onScroll?.(sticky, s)
      },
    },
    { context: 'Scroll', isActive },
  )

  // Modal pager keys — transcript mode only. less/tmux copy-mode lineage:
  // ctrl+u/d (half-page), ctrl+b/f (full-page), g/G (top/bottom). Tom's
  // resolution (2026-03-15): "In ctrl-o mode, ctrl-u, ctrl-d, etc. should
  // roughly just work!" — transcript is the copy-mode container.
  //
  // Safe because the conflicting handlers aren't reachable here:
  //   ctrl+u → kill-line, ctrl+d → exit: PromptInput not mounted
  //   ctrl+b → task:background: TaskBackgroundKeybinding inactive without a
  //            foreground task
  //   ctrl+f → chat:killAgents moved to ctrl+x ctrl+k; no conflict
  //   g/G → printable chars: no prompt to eat them, no vim/sticky gate needed
  //
  // Search (`/`, n/N) is NOT here: it ships in useReplTranscript (the
  // "Search mode keybinding" useInput) and drives VirtualMessageList's
  // JumpHandle, because match positions are only computable where the
  // message list is.
  useInput(
    (input, key, event) => {
      const s = scrollRef.current
      if (!s) return
      const sticky = applyModalPagerAction(s, modalPagerAction(input, key), d =>
        translateSelectionForJump(s, d),
      )
      if (sticky === null) return
      onScroll?.(sticky, s)
      event.stopImmediatePropagation()
    },
    { isActive: isActive && isModal },
  )

  // Esc clears selection; any other keystroke also clears it (matches
  // native terminal behavior where selection disappears on input).
  // Ctrl+C copies when a selection exists — needed on legacy terminals
  // where ctrl+shift+c sends the same byte (\x03, shift is lost) and
  // cmd+c never reaches the pty (terminal intercepts it for Edit > Copy).
  // Handled via raw useInput so we can conditionally consume: Esc/Ctrl+C
  // only stop propagation when a selection exists, letting them still work
  // for cancel-request / interrupt otherwise. Other keys never stop
  // propagation — they're observed to clear selection as a side-effect.
  // The selection:copy keybinding (ctrl+shift+c / cmd+c) registers above
  // via useKeybindings and consumes its event before reaching here.
  useInput(
    (input, key, event) => {
      if (!selection.hasSelection()) return
      if (key.escape) {
        selection.clearSelection()
        event.stopImmediatePropagation()
        return
      }
      if (key.ctrl && !key.shift && !key.meta && input === 'c') {
        copyAndToast()
        event.stopImmediatePropagation()
        return
      }
      const move = selectionFocusMoveForKey(key)
      if (move) {
        selection.moveFocus(move)
        event.stopImmediatePropagation()
        return
      }
      if (shouldClearSelectionOnKey(key)) {
        selection.clearSelection()
      }
    },
    { isActive },
  )

  useDragToScroll(scrollRef, selection, isActive, onScroll)
  useCopyOnSelect(selection, isActive, showCopiedToast)
  useSelectionBgColor(selection)

  return null
}

/**
 * Auto-scroll the ScrollBox when the user drags a selection past its top or
 * bottom edge. The anchor is shifted in the opposite direction so it stays
 * on the same content (content that was at viewport row N is now at row N±d
 * after scrolling by d). Focus stays at the mouse position (edge row).
 *
 * Selection coords are screen-buffer-local, so the anchor is clamped to the
 * viewport bounds once the original content scrolls out. To preserve the full
 * selection, rows about to scroll out are captured into scrolledOffAbove/
 * scrolledOffBelow before each scroll step and joined back in by
 * getSelectedText.
 */
function useDragToScroll(
  scrollRef: RefObject<ScrollBoxHandle | null>,
  selection: ReturnType<typeof useSelection>,
  isActive: boolean,
  onScroll: Props['onScroll'],
): void {
  const timerRef = useRef<NodeJS.Timeout | null>(null)
  const dirRef = useRef<-1 | 0 | 1>(0) // -1 scrolling up, +1 down, 0 idle
  // Survives stop() — reset only on drag-finish. See check() for semantics.
  const lastScrolledDirRef = useRef<-1 | 0 | 1>(0)
  const ticksRef = useRef(0)
  // onScroll may change identity every render (if not memoized by caller).
  // Read through a ref so the effect doesn't re-subscribe and kill the timer
  // on each scroll-induced re-render.
  const onScrollRef = useRef(onScroll)
  onScrollRef.current = onScroll

  useEffect(() => {
    if (!isActive) return

    function stop(): void {
      dirRef.current = 0
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }

    function tick(): void {
      const sel = selection.getState()
      const s = scrollRef.current
      const dir = dirRef.current
      // dir === 0 defends against a stale interval (start() may have set one
      // after the immediate tick already called stop() at a scroll boundary).
      // ticks cap defends against a lost release event (mouse released
      // outside terminal window) leaving isDragging stuck true.
      if (
        !sel?.isDragging ||
        !sel.focus ||
        !s ||
        dir === 0 ||
        ++ticksRef.current > AUTOSCROLL_MAX_TICKS
      ) {
        stop()
        return
      }
      // scrollBy accumulates into pendingScrollDelta; the screen buffer
      // doesn't update until the next render drains it. If a previous
      // tick's scroll hasn't drained yet, captureScrolledRows would read
      // stale content (same rows as last tick → duplicated in the
      // accumulator AND missing the rows that actually scrolled out).
      // Skip this tick; the 50ms interval will retry after Ink's 16ms
      // render catches up. Also prevents shiftAnchor from desyncing.
      if (s.getPendingDelta() !== 0) return
      const top = s.getViewportTop()
      const bottom = top + s.getViewportHeight() - 1
      // Clamp anchor within [top, bottom]. Not [0, bottom]: the ScrollBox
      // padding row at 0 would produce a blank line between scrolledOffAbove
      // and the on-screen content in getSelectedText. The padding-row
      // highlight was a minor visual nicety; text correctness wins.
      if (dir < 0) {
        if (s.getScrollTop() <= 0) {
          stop()
          return
        }
        // Scrolling up: content moves down in viewport, so anchor row +N.
        // Clamp to actual scroll distance so anchor stays in sync when near
        // the top boundary (renderer clamps scrollTop to 0 on drain).
        const actual = Math.min(AUTOSCROLL_LINES, s.getScrollTop())
        // Capture rows about to scroll out the BOTTOM before scrollBy
        // overwrites them. Only rows inside the selection are captured
        // (captureScrolledRows intersects with selection bounds).
        selection.captureScrolledRows(bottom - actual + 1, bottom, 'below')
        selection.shiftAnchor(actual, 0, bottom)
        s.scrollBy(-AUTOSCROLL_LINES)
      } else {
        const max = Math.max(0, s.getScrollHeight() - s.getViewportHeight())
        if (s.getScrollTop() >= max) {
          stop()
          return
        }
        // Scrolling down: content moves up in viewport, so anchor row -N.
        // Clamp to actual scroll distance so anchor stays in sync when near
        // the bottom boundary (renderer clamps scrollTop to max on drain).
        const actual = Math.min(AUTOSCROLL_LINES, max - s.getScrollTop())
        // Capture rows about to scroll out the TOP.
        selection.captureScrolledRows(top, top + actual - 1, 'above')
        selection.shiftAnchor(-actual, top, bottom)
        s.scrollBy(AUTOSCROLL_LINES)
      }
      onScrollRef.current?.(false, s)
    }

    function start(dir: -1 | 1): void {
      // Record BEFORE early-return: the empty-accumulator reset in check()
      // may have zeroed this during the pre-crossing phase (accumulators
      // empty until the anchor row enters the capture range). Re-record
      // on every call so the corruption is instantly healed.
      lastScrolledDirRef.current = dir
      if (dirRef.current === dir) return // already going this way
      stop()
      dirRef.current = dir
      ticksRef.current = 0
      tick()
      // tick() may have hit a scroll boundary and called stop() (dir reset to
      // 0). Only start the interval if we're still going — otherwise the
      // interval would run forever with dir === 0 doing nothing useful.
      if (dirRef.current === dir) {
        timerRef.current = setInterval(tick, AUTOSCROLL_INTERVAL_MS)
      }
    }

    // Re-evaluated on every selection change (start/drag/finish/clear).
    // Drives drag-to-scroll autoscroll when the drag leaves the viewport.
    // Prior versions broke sticky here on drag-start to prevent selection
    // drift during streaming — ink.tsx now translates selection coords by
    // the follow delta instead (native terminal behavior: view keeps
    // scrolling, highlight walks up with the text). Keeping sticky also
    // avoids useVirtualScroll's tail-walk → forward-walk phantom growth.
    function check(): void {
      const s = scrollRef.current
      if (!s) {
        stop()
        return
      }
      const top = s.getViewportTop()
      const bottom = top + s.getViewportHeight() - 1
      const sel = selection.getState()
      // Pass the LAST-scrolled direction (not dirRef) so the anchor guard is
      // bypassed after shiftAnchor has clamped anchor toward row 0. Using
      // lastScrolledDirRef (survives stop()) lets autoscroll resume after a
      // brief mouse dip into the viewport. Same-direction only — a mouse
      // jump from below-bottom to above-top must stop, since reversing while
      // the scrolledOffAbove/Below accumulators hold the prior direction's
      // rows would duplicate text in getSelectedText. Reset on drag-finish
      // OR when both accumulators are empty: startSelection clears them
      // (selection.ts), so a new drag after a lost-release (isDragging
      // stuck true, the reason AUTOSCROLL_MAX_TICKS exists) still resets.
      // Safe: start() below re-records lastScrolledDirRef before its
      // early-return, so a mid-scroll reset here is instantly undone.
      if (
        !sel?.isDragging ||
        (sel.scrolledOffAbove.length === 0 && sel.scrolledOffBelow.length === 0)
      ) {
        lastScrolledDirRef.current = 0
      }
      const dir = dragScrollDirection(
        sel,
        top,
        bottom,
        lastScrolledDirRef.current,
      )
      if (dir === 0) {
        // Blocked reversal: focus jumped to the opposite edge (off-window
        // drag return, fast flick). handleSelectionDrag already moved focus
        // past the anchor, flipping selectionBounds — the accumulator is
        // now orphaned (holds rows on the wrong side). Clear it so
        // getSelectedText matches the visible highlight.
        if (lastScrolledDirRef.current !== 0 && sel?.focus) {
          const want = sel.focus.row < top ? -1 : sel.focus.row > bottom ? 1 : 0
          if (want !== 0 && want !== lastScrolledDirRef.current) {
            sel.scrolledOffAbove = []
            sel.scrolledOffBelow = []
            sel.scrolledOffAboveSW = []
            sel.scrolledOffBelowSW = []
            lastScrolledDirRef.current = 0
          }
        }
        stop()
      } else start(dir)
    }

    const unsubscribe = selection.subscribe(check)
    return () => {
      unsubscribe()
      stop()
      lastScrolledDirRef.current = 0
    }
  }, [isActive, scrollRef, selection])
}
