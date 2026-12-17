import figures from 'figures'
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useNotifications } from 'src/context/notifications.js'
import { useAppState, useSetAppState } from 'src/state/AppState.js'
import type { KeyboardEvent } from '../../../ink/events/keyboard-event.js'
import { Box, Text } from '../../../ink.js'
import { editFileInEditor } from '../../../utils/promptEditor.js'
import {
  isAutoModeActive,
  setAutoModeActive,
} from '../../../utils/permissions/autoModeState.js'
import { type OptionWithDescription, Select } from '../../CustomSelect/index.js'
import { Markdown } from '../../Markdown.js'
import { PermissionDialog } from '../PermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import { PermissionRuleExplanation } from '../PermissionRuleExplanation.js'
import type { PastedContent } from '../../../utils/config.js'
import type { ImageDimensions } from '../../../utils/imageResizer.js'
import {
  createPastedImageContent,
  filterImageAttachments,
  persistPastedImageContent,
} from '../../../utils/pastedImage.js'
import {
  activateAutoModeForPlanExit,
  applyPlanImplementationMessage,
  autoNameSessionFromPlan,
  buildPermissionUpdates,
  buildPlanExitImageBlocks,
  deactivateAutoModeForPlanExit,
  getPlanContextUsedPercent,
  getPlanEditorDisplayInfo,
  isGoingToAutoMode,
  markPlanModeExited,
  resolveKeepContextMode,
  resolvePlanDialogData,
  resolvePlanImplementationMode,
  resolveStandardMode,
  shouldActivateAutoForResume,
  type PlanResponseValue as ResponseValue,
} from './exitPlanModeModel.js'

export {
  autoNameSessionFromPlan,
  buildPermissionUpdates,
} from './exitPlanModeModel.js'

export function ExitPlanModePermissionRequest({
  toolUseConfirm,
  onDone,
  onReject,
  setStickyFooter,
  wirePlan,
}: PermissionRequestProps & {
  /**
   * Plan text supplied by the caller instead of the local disk read. Set by
   * the wire viewer's plan tray, where the request's `ui` payload carries the
   * plan the session wrote (a viewer without the session's filesystem — or
   * without its plan-slug session scope — cannot re-derive it).
   */
  wirePlan?: { filePath: string; content: string }
}): React.ReactNode {
  const toolPermissionContext = useAppState(s => s.toolPermissionContext)
  const setAppState = useSetAppState()
  const { addNotification } = useNotifications()
  // Feedback text from the 'No' option's input. Threaded through onAllow as
  // acceptFeedback when the user approves — lets users annotate the plan
  // ("also update the README") without a reject+re-plan round-trip.
  const [planFeedback, setPlanFeedback] = useState('')
  const [pastedContents, setPastedContents] = useState<
    Record<number, PastedContent>
  >({})
  const nextPasteIdRef = useRef(0)

  const showClearContext =
    useAppState(s => s.settings.showClearContextOnPlanAccept) ?? false
  const usage = toolUseConfirm.assistantMessage.message.usage
  const { mode, isAutoModeAvailable, isBypassPermissionsModeAvailable } =
    toolPermissionContext
  const options = useMemo(
    () =>
      buildPlanApprovalOptions({
        showClearContext,
        usedPercent: showClearContext
          ? getPlanContextUsedPercent(usage, mode)
          : null,
        isAutoModeAvailable,
        isBypassPermissionsModeAvailable,
        onFeedbackChange: setPlanFeedback,
      }),
    [
      showClearContext,
      usage,
      mode,
      isAutoModeAvailable,
      isBypassPermissionsModeAvailable,
    ],
  )

  function onImagePaste(
    base64Image: string,
    mediaType?: string,
    filename?: string,
    dimensions?: ImageDimensions,
    _sourcePath?: string,
  ) {
    const pasteId = nextPasteIdRef.current++
    const newContent: PastedContent = createPastedImageContent({
      id: pasteId,
      base64Image,
      mediaType,
      filename,
      dimensions,
    })
    persistPastedImageContent(newContent)
    setPastedContents(prev => ({ ...prev, [pasteId]: newContent }))
  }

  const onRemoveImage = useCallback((id: number) => {
    setPastedContents(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const imageAttachments = filterImageAttachments(pastedContents)
  const hasImages = imageAttachments.length > 0

  const { planFilePath, initialPlan, isEmpty } = resolvePlanDialogData(wirePlan)
  const [currentPlan, setCurrentPlan] = useState(initialPlan)
  const [showSaveMessage, setShowSaveMessage] = useState(false)
  // Track Ctrl+G local edits so updatedInput can include the plan (the tool
  // only echoes the plan in tool_result when input.plan is set — otherwise
  // the model already has it in context from writing the plan file).
  const [planEditedLocally, setPlanEditedLocally] = useState(false)

  useEffect(() => {
    if (showSaveMessage) {
      const timer = setTimeout(setShowSaveMessage, 5000, false)
      return () => clearTimeout(timer)
    }
  }, [showSaveMessage])

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrl && e.key === 'g') {
      e.preventDefault()

      void (async () => {
        const result = await editFileInEditor(planFilePath)
        if (result.error) {
          addNotification({
            key: 'external-editor-error',
            text: result.error,
            color: 'warning',
            priority: 'high',
          })
        }
        if (result.content !== null) {
          if (result.content !== currentPlan) setPlanEditedLocally(true)
          setCurrentPlan(result.content)
          setShowSaveMessage(true)
        }
      })()
      return
    }

    if (e.shift && e.key === 'tab') {
      e.preventDefault()
      void handleResponse(
        showClearContext ? 'yes-accept-edits' : 'yes-accept-edits-keep-context',
      )
      return
    }
  }

  async function handleResponse(value: ResponseValue): Promise<void> {
    const trimmedFeedback = planFeedback.trim()
    const acceptFeedback = trimmedFeedback || undefined

    // The tool reads the plan from disk; pass plan in input only when the user
    // edited it via Ctrl+G so the tool echoes the edit in tool_result
    // (otherwise the model never sees the user's changes).
    const updatedInput = planEditedLocally ? { plan: currentPlan } : {}

    // If auto was active during plan (from auto mode or opt-in) and NOT going
    // to auto, deactivate auto + restore permissions + fire exit attachment.
    const goingToAuto = isGoingToAutoMode(value)
    // isAutoModeActive() is the authoritative signal — prePlanMode/
    // strippedDangerousRules are stale after transitionPlanAutoMode
    // deactivates mid-plan (would cause duplicate exit attachment).
    const autoWasUsedDuringPlan = isAutoModeActive()
    if (value !== 'no' && !goingToAuto && autoWasUsedDuringPlan) {
      deactivateAutoModeForPlanExit(setAppState)
    }

    // Clear-context options: set pending plan implementation and reject the dialog
    // The REPL will handle context clear and trigger a fresh query
    // Keep-context options skip this block and go through the normal flow below
    const isResumeAutoOption = value === 'yes-resume-auto-mode'
    const isKeepContextOption =
      value === 'yes-accept-edits-keep-context' ||
      value === 'yes-default-keep-context' ||
      isResumeAutoOption

    if (value !== 'no') {
      autoNameSessionFromPlan(currentPlan, setAppState, !isKeepContextOption)
    }

    if (value !== 'no' && !isKeepContextOption) {
      const { mode, shouldActivateAutoMode } =
        resolvePlanImplementationMode(value)
      if (shouldActivateAutoMode) {
        setAutoModeActive(true)
      }

      applyPlanImplementationMessage({
        setAppState,
        currentPlan,
        mode,
        acceptFeedback,
      })

      markPlanModeExited()
      onDone()
      onReject()
      // Reject the tool use to unblock the query loop
      // The REPL will see pendingInitialQuery and trigger fresh query
      toolUseConfirm.onReject()
      return
    }

    // Handle auto keep-context option — needs special handling because
    // buildPermissionUpdates maps auto to 'default' via toExternalPermissionMode.
    // We set the mode directly via setAppState and sync the bootstrap state.
    if (shouldActivateAutoForResume(value)) {
      activateAutoModeForPlanExit(setAppState)
      onDone()
      toolUseConfirm.onAllow(updatedInput, [], acceptFeedback)
      return
    }

    // Handle keep-context options (goes through normal onAllow flow)
    // yes-resume-auto-mode falls through here when the auto mode gate is
    // disabled (e.g. circuit breaker fired after the dialog rendered).
    // Without this fallback the function would return without resolving the
    // dialog, leaving the query loop blocked and safety state corrupted.
    const keepContextMode = resolveKeepContextMode(
      value,
      toolPermissionContext.isBypassPermissionsModeAvailable,
    )
    if (keepContextMode) {
      markPlanModeExited()
      onDone()
      toolUseConfirm.onAllow(
        updatedInput,
        buildPermissionUpdates(keepContextMode),
        acceptFeedback,
      )
      return
    }

    const standardMode = resolveStandardMode(value)
    if (standardMode) {
      markPlanModeExited()
      onDone()
      toolUseConfirm.onAllow(
        updatedInput,
        buildPermissionUpdates(standardMode),
        acceptFeedback,
      )
      return
    }

    // Handle 'no' - stay in plan mode
    if (value === 'no') {
      if (!trimmedFeedback && !hasImages) {
        // No feedback yet - user is still on the input field
        return
      }

      const imageBlocks = hasImages
        ? await buildPlanExitImageBlocks(imageAttachments)
        : undefined

      onDone()
      onReject()
      toolUseConfirm.onReject(
        trimmedFeedback || (hasImages ? '(See attached image)' : undefined),
        imageBlocks && imageBlocks.length > 0 ? imageBlocks : undefined,
      )
    }
  }

  const { editorName, displayPath: planDisplayPath } =
    getPlanEditorDisplayInfo(planFilePath)

  // Sticky footer: when setStickyFooter is provided (fullscreen mode), the
  // Select options render in FullscreenLayout's `bottom` slot so they stay
  // visible while the user scrolls through a long plan. handleResponse is
  // wrapped in a ref so the JSX (set once per options/images change) can call
  // the latest closure without re-registering on every keystroke. React
  // reconciles the sticky-footer Select by type, preserving focus/input state.
  const handleResponseRef = useRef(handleResponse)
  handleResponseRef.current = handleResponse
  const handleCancelRef = useRef<() => void>(undefined)
  handleCancelRef.current = () => {
    onDone()
    onReject()
    toolUseConfirm.onReject()
  }
  const useStickyFooter = !isEmpty && !!setStickyFooter
  useLayoutEffect(() => {
    if (!useStickyFooter) return
    setStickyFooter(
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor="planMode"
        borderLeft={false}
        borderRight={false}
        borderBottom={false}
        paddingX={1}
      >
        <Text dimColor>Would you like to proceed?</Text>
        <Box marginTop={1}>
          <Select
            options={options}
            inputColumnsOffset={2}
            onChange={v => void handleResponseRef.current(v)}
            onCancel={() => handleCancelRef.current?.()}
            onImagePaste={onImagePaste}
            pastedContents={pastedContents}
            onRemoveImage={onRemoveImage}
          />
        </Box>
        {editorName && (
          <Box flexDirection="row" gap={1} marginTop={1}>
            <Text dimColor>ctrl-g to edit in </Text>
            <Text bold dimColor>
              {editorName}
            </Text>
            {planFilePath && <Text dimColor> · {planDisplayPath}</Text>}
            {showSaveMessage && (
              <>
                <Text dimColor>{' · '}</Text>
                <Text color="success">{figures.tick}Plan saved!</Text>
              </>
            )}
          </Box>
        )}
      </Box>,
    )
    return () => setStickyFooter(null)
    // onImagePaste/onRemoveImage are stable (useCallback/useRef-backed above)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    useStickyFooter,
    setStickyFooter,
    options,
    pastedContents,
    editorName,
    planFilePath,
    showSaveMessage,
  ])

  // Simplified UI for empty plans
  if (isEmpty) {
    function handleEmptyPlanResponse(value: 'yes' | 'no'): void {
      if (value === 'yes') {
        const autoWasUsedDuringPlan = isAutoModeActive()
        if (autoWasUsedDuringPlan) {
          deactivateAutoModeForPlanExit(setAppState)
        }
        markPlanModeExited()
        onDone()
        toolUseConfirm.onAllow({}, [
          { type: 'setMode', mode: 'default', destination: 'session' },
        ])
      } else {
        onDone()
        onReject()
        toolUseConfirm.onReject()
      }
    }

    return (
      <PermissionDialog color="planMode" title="Exit plan mode?">
        <Box flexDirection="column" paddingX={1} marginTop={1}>
          <Text>Claude wants to exit plan mode</Text>
          <Box marginTop={1}>
            <Select
              options={[
                { label: 'Yes', value: 'yes' as const },
                { label: 'No', value: 'no' as const },
              ]}
              onChange={handleEmptyPlanResponse}
              onCancel={() => {
                onDone()
                onReject()
                toolUseConfirm.onReject()
              }}
            />
          </Box>
        </Box>
      </PermissionDialog>
    )
  }

  return (
    <Box
      flexDirection="column"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <PermissionDialog
        color="planMode"
        title="Ready to code?"
        innerPaddingX={0}
      >
        <Box flexDirection="column" marginTop={1}>
          <Box paddingX={1} flexDirection="column">
            <Text>Here is Claude&apos;s plan:</Text>
          </Box>
          <Box
            borderColor="subtle"
            borderStyle="dashed"
            flexDirection="column"
            borderLeft={false}
            borderRight={false}
            paddingX={1}
            marginBottom={1}
            // Necessary for Windows Terminal to render properly
            overflow="hidden"
          >
            <Markdown>{currentPlan}</Markdown>
          </Box>
          <Box flexDirection="column" paddingX={1}>
            <PermissionRuleExplanation
              permissionResult={toolUseConfirm.permissionResult}
              toolType="tool"
            />
            {!useStickyFooter && (
              <>
                <Text dimColor>
                  Claude has written up a plan and is ready to execute. Would
                  you like to proceed?
                </Text>
                <Box marginTop={1}>
                  <Select
                    options={options}
                    inputColumnsOffset={2}
                    onChange={handleResponse}
                    onCancel={() => handleCancelRef.current?.()}
                    onImagePaste={onImagePaste}
                    pastedContents={pastedContents}
                    onRemoveImage={onRemoveImage}
                  />
                </Box>
              </>
            )}
          </Box>
        </Box>
      </PermissionDialog>
      {!useStickyFooter && editorName && (
        <Box flexDirection="row" gap={1} paddingX={1} marginTop={1}>
          <Box>
            <Text dimColor>ctrl-g to edit in </Text>
            <Text bold dimColor>
              {editorName}
            </Text>
            {planFilePath && <Text dimColor> · {planDisplayPath}</Text>}
          </Box>
          {showSaveMessage && (
            <Box>
              <Text dimColor>{' · '}</Text>
              <Text color="success">{figures.tick}Plan saved!</Text>
            </Box>
          )}
        </Box>
      )}
    </Box>
  )
}

/** @internal Exported for testing. */
export function buildPlanApprovalOptions({
  showClearContext,
  usedPercent,
  isAutoModeAvailable,
  isBypassPermissionsModeAvailable,
  onFeedbackChange,
}: {
  showClearContext: boolean
  usedPercent: number | null
  isAutoModeAvailable: boolean | undefined
  isBypassPermissionsModeAvailable: boolean | undefined
  onFeedbackChange: (v: string) => void
}): OptionWithDescription<ResponseValue>[] {
  const options: OptionWithDescription<ResponseValue>[] = []
  const usedLabel = usedPercent !== null ? ` (${usedPercent}% used)` : ''

  if (showClearContext) {
    if (isAutoModeAvailable) {
      options.push({
        label: `Yes, clear context${usedLabel} and use auto mode`,
        value: 'yes-auto-clear-context',
      })
    } else if (isBypassPermissionsModeAvailable) {
      options.push({
        label: `Yes, clear context${usedLabel} and bypass permissions`,
        value: 'yes-bypass-permissions',
      })
    } else {
      options.push({
        label: `Yes, clear context${usedLabel} and auto-accept edits`,
        value: 'yes-accept-edits',
      })
    }
  }

  // Slot 2: keep-context with elevated mode (same priority: auto > bypass > edits).
  if (isAutoModeAvailable) {
    options.push({
      label: 'Yes, and use auto mode',
      value: 'yes-resume-auto-mode',
    })
  } else if (isBypassPermissionsModeAvailable) {
    options.push({
      label: 'Yes, and bypass permissions',
      value: 'yes-accept-edits-keep-context',
    })
  } else {
    options.push({
      label: 'Yes, auto-accept edits',
      value: 'yes-accept-edits-keep-context',
    })
  }

  options.push({
    label: 'Yes, manually approve edits',
    value: 'yes-default-keep-context',
  })

  options.push({
    type: 'input',
    label: 'No, keep planning',
    value: 'no',
    placeholder: 'Tell Claude what to change',
    description: 'shift+tab to approve with this feedback',
    onChange: onFeedbackChange,
  })

  return options
}
