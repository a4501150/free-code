import React, {
  Suspense,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useSettings } from '../../../hooks/useSettings.js'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'
import { useTheme } from '../../../ink.js'
import { useKeybindings } from '../../../keybindings/useKeybinding.js'
import { useAppState } from '../../../state/AppState.js'
import {
  type CliHighlight,
  getCliHighlightPromise,
} from '../../../utils/cliHighlight.js'
import type { PastedContent } from '../../../utils/config.js'
import type { ImageDimensions } from '../../../utils/imageResizer.js'
import { logError } from '../../../utils/log.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import { QuestionView } from './QuestionView.js'
import { SubmitQuestionsView } from './SubmitQuestionsView.js'
import {
  areAllQuestionsAnswered,
  buildAnswerAnnotations,
  buildClarificationFeedback,
  buildPlanInterviewFeedback,
  buildQuestionAnswer,
  buildSubmittedInput,
  computeQuestionLayout,
  convertImagesToBlocks,
  getMaxQuestionIndex,
  getPastedImageAttachments,
  getPlanFilePathForMode,
  parseAskUserQuestions,
} from './questionRequestModel.js'
import {
  createPastedImageContent,
  persistPastedImageContent,
} from '../../../utils/pastedImage.js'
import { useMultipleChoiceState } from './use-multiple-choice-state.js'

export function AskUserQuestionPermissionRequest(
  props: PermissionRequestProps,
): React.ReactNode {
  const settings = useSettings()
  if (settings.syntaxHighlightingDisabled) {
    return <AskUserQuestionPermissionRequestBody {...props} highlight={null} />
  }
  return (
    <Suspense
      fallback={
        <AskUserQuestionPermissionRequestBody {...props} highlight={null} />
      }
    >
      <AskUserQuestionWithHighlight {...props} />
    </Suspense>
  )
}

function AskUserQuestionWithHighlight(
  props: PermissionRequestProps,
): React.ReactNode {
  const highlight = use(getCliHighlightPromise())
  return (
    <AskUserQuestionPermissionRequestBody {...props} highlight={highlight} />
  )
}

function AskUserQuestionPermissionRequestBody({
  toolUseConfirm,
  onDone,
  onReject,
  highlight,
}: PermissionRequestProps & {
  highlight: CliHighlight | null
}): React.ReactNode {
  // Memoize parse result: safeParse returns a new object (and new `questions`
  // array) on every call. Without this, the render-body ref writes below make
  // React Compiler bail out on this component, so nothing is auto-memoized —
  // `questions` changes identity every render, and the `globalContentHeight`
  // useMemo (which runs applyMarkdown over every preview) never hits its cache.
  // `toolUseConfirm.input` is stable for the dialog's lifetime (this tool
  // returns `behavior: 'ask'` directly and never goes through the classifier).
  const questions = useMemo(
    () => parseAskUserQuestions(toolUseConfirm.input),
    [toolUseConfirm.input],
  )
  const { rows: terminalRows } = useTerminalSize()
  const [theme] = useTheme()

  const { globalContentHeight, globalContentWidth } = useMemo(
    () => computeQuestionLayout({ questions, terminalRows, theme, highlight }),
    [questions, terminalRows, theme, highlight],
  )
  const [pastedContentsByQuestion, setPastedContentsByQuestion] = useState<
    Record<string, Record<number, PastedContent>>
  >({})
  const nextPasteIdRef = useRef(0)

  function onImagePaste(
    questionText: string,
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
    setPastedContentsByQuestion(prev => ({
      ...prev,
      [questionText]: { ...(prev[questionText] ?? {}), [pasteId]: newContent },
    }))
  }

  const onRemoveImage = useCallback((questionText: string, id: number) => {
    setPastedContentsByQuestion(prev => {
      const questionContents = { ...(prev[questionText] ?? {}) }
      delete questionContents[id]
      return { ...prev, [questionText]: questionContents }
    })
  }, [])

  const allImageAttachments = getPastedImageAttachments(
    pastedContentsByQuestion,
  )

  const toolPermissionContextMode = useAppState(
    s => s.toolPermissionContext.mode,
  )
  const planFilePath = getPlanFilePathForMode(toolPermissionContextMode)

  const state = useMultipleChoiceState()
  const {
    currentQuestionIndex,
    answers,
    questionStates,
    isInTextInput,
    nextQuestion,
    prevQuestion,
    updateQuestionState,
    setAnswer,
    setTextInputMode,
  } = state

  const currentQuestion =
    currentQuestionIndex < (questions?.length || 0)
      ? questions?.[currentQuestionIndex]
      : null

  const isInSubmitView = currentQuestionIndex === (questions?.length || 0)
  const allQuestionsAnswered = areAllQuestionsAnswered(questions, answers)

  const hideSubmitTab = questions.length === 1 && !questions[0]?.multiSelect

  const handleCancel = useCallback(() => {
    onDone()
    onReject()
    toolUseConfirm.onReject()
  }, [onDone, onReject, toolUseConfirm])

  const handleRespondToClaude = useCallback(async () => {
    const feedback = buildClarificationFeedback(questions, answers)
    const imageBlocks = await convertImagesToBlocks(allImageAttachments)

    onDone()
    toolUseConfirm.onReject(
      feedback,
      imageBlocks && imageBlocks.length > 0 ? imageBlocks : undefined,
    )
  }, [questions, answers, onDone, toolUseConfirm, allImageAttachments])

  const handleFinishPlanInterview = useCallback(async () => {
    const feedback = buildPlanInterviewFeedback(questions, answers)
    const imageBlocks = await convertImagesToBlocks(allImageAttachments)

    onDone()
    toolUseConfirm.onReject(
      feedback,
      imageBlocks && imageBlocks.length > 0 ? imageBlocks : undefined,
    )
  }, [questions, answers, onDone, toolUseConfirm, allImageAttachments])

  const submitAnswers = useCallback(
    async (answersToSubmit: Record<string, string>) => {
      const annotations = buildAnswerAnnotations({
        questions,
        answersToSubmit,
        questionStates,
      })
      const updatedInput = buildSubmittedInput({
        input: toolUseConfirm.input,
        answersToSubmit,
        annotations,
      })

      const contentBlocks = await convertImagesToBlocks(allImageAttachments)

      onDone()
      toolUseConfirm.onAllow(
        updatedInput as typeof toolUseConfirm.input,
        [],
        undefined,
        contentBlocks && contentBlocks.length > 0 ? contentBlocks : undefined,
      )
    },
    [toolUseConfirm, onDone, questions, questionStates, allImageAttachments],
  )

  const handleQuestionAnswer = useCallback(
    (
      questionText: string,
      label: string | string[],
      textInput?: string,
      shouldAdvance: boolean = true,
    ) => {
      const answer = buildQuestionAnswer({
        questionText,
        label,
        textInput,
        pastedContentsByQuestion,
      })

      const isMultiSelect = Array.isArray(label)
      const isSingleQuestion = questions.length === 1
      if (!isMultiSelect && isSingleQuestion && shouldAdvance) {
        const updatedAnswers = {
          ...answers,
          [questionText]: answer,
        }
        void submitAnswers(updatedAnswers).catch(logError)
        return
      }

      setAnswer(questionText, answer, shouldAdvance)
    },
    [
      setAnswer,
      questions.length,
      answers,
      submitAnswers,
      pastedContentsByQuestion,
    ],
  )

  function handleFinalResponse(value: 'submit' | 'cancel'): void {
    if (value === 'cancel') {
      handleCancel()
      return
    }

    if (value === 'submit') {
      void submitAnswers(answers).catch(logError)
    }
  }

  // When submit tab is hidden, don't allow navigating past the last question
  const maxIndex = getMaxQuestionIndex(questions, hideSubmitTab)

  const handleTabPrev = useCallback(() => {
    if (currentQuestionIndex > 0) {
      prevQuestion()
    }
  }, [currentQuestionIndex, prevQuestion])

  const handleTabNext = useCallback(() => {
    if (currentQuestionIndex < maxIndex) {
      nextQuestion()
    }
  }, [currentQuestionIndex, maxIndex, nextQuestion])

  // Use keybindings system for question navigation (left/right arrows, tab/shift+tab)
  // Raw useInput doesn't work because the keybinding system resolves left/right arrows
  // to tabs:next/tabs:previous and may stopImmediatePropagation before useInput fires.
  // Child components (e.g., PreviewQuestionView) also register their own tabs:next/tabs:previous
  // keybindings to ensure reliable handling regardless of listener ordering.
  useKeybindings(
    {
      'tabs:previous': handleTabPrev,
      'tabs:next': handleTabNext,
    },
    { context: 'Tabs', isActive: !(isInTextInput && !isInSubmitView) },
  )

  if (currentQuestion) {
    return (
      <>
        <QuestionView
          question={currentQuestion}
          questions={questions}
          currentQuestionIndex={currentQuestionIndex}
          answers={answers}
          questionStates={questionStates}
          hideSubmitTab={hideSubmitTab}
          minContentHeight={globalContentHeight}
          minContentWidth={globalContentWidth}
          planFilePath={planFilePath}
          onUpdateQuestionState={updateQuestionState}
          onAnswer={handleQuestionAnswer}
          onTextInputFocus={setTextInputMode}
          onCancel={handleCancel}
          onSubmit={nextQuestion}
          onTabPrev={handleTabPrev}
          onTabNext={handleTabNext}
          onRespondToClaude={handleRespondToClaude}
          onFinishPlanInterview={handleFinishPlanInterview}
          onImagePaste={(base64, mediaType, filename, dims, path) =>
            onImagePaste(
              currentQuestion.question,
              base64,
              mediaType,
              filename,
              dims,
              path,
            )
          }
          pastedContents={
            pastedContentsByQuestion[currentQuestion.question] ?? {}
          }
          onRemoveImage={id => onRemoveImage(currentQuestion.question, id)}
        />
      </>
    )
  }

  if (isInSubmitView) {
    return (
      <>
        <SubmitQuestionsView
          questions={questions}
          currentQuestionIndex={currentQuestionIndex}
          answers={answers}
          allQuestionsAnswered={allQuestionsAnswered}
          permissionResult={toolUseConfirm.permissionResult}
          minContentHeight={globalContentHeight}
          onFinalResponse={handleFinalResponse}
        />
      </>
    )
  }

  // This should never be reached
  return null
}
