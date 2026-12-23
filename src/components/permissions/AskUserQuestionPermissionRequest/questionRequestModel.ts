import type {
  DomainBase64Source,
  DomainUserImageBlock,
} from '../../../types/domain.js'
import type { CliHighlight } from '../../../utils/cliHighlight.js'
import type { PastedContent } from '../../../utils/config.js'
import { maybeResizeAndDownsampleImageBlock } from '../../../utils/imageResizer.js'
import { applyMarkdown } from '../../../utils/markdown.js'
import { filterImageAttachments } from '../../../utils/pastedImage.js'
import { getPlanFilePath } from '../../../utils/plans.js'
import type { ThemeName } from '../../../utils/theme.js'
import { stringWidth } from '../../../ink/stringWidth.js'
import type { Question } from '../../../tools/AskUserQuestionTool/AskUserQuestionTool.js'
import { AskUserQuestionTool } from '../../../tools/AskUserQuestionTool/AskUserQuestionTool.js'
import type { QuestionState } from './use-multiple-choice-state.js'

const MIN_CONTENT_HEIGHT = 12
const MIN_CONTENT_WIDTH = 40
// Lines used by chrome around the content area (nav bar, title, footer, help text, etc.)
const CONTENT_CHROME_OVERHEAD = 15
// Footer (divider + "Chat about this" + optional plan) + help text ≈ 7 lines
const FOOTER_HELP_LINES = 7
// Matches the constant in PreviewQuestionView.tsx — lines used by non-preview
// elements within the content area.
const PREVIEW_OVERHEAD = 11

export function parseAskUserQuestions(input: unknown): Question[] {
  const result = AskUserQuestionTool.inputSchema.safeParse(input)
  return result.success ? result.data.questions || [] : []
}

export function computeQuestionLayout({
  questions,
  terminalRows,
  theme,
  highlight,
}: {
  questions: Question[]
  terminalRows: number
  theme: ThemeName
  highlight: CliHighlight | null
}): { globalContentHeight: number; globalContentWidth: number } {
  let maxHeight = 0
  let maxWidth = 0

  const maxAllowedHeight = Math.max(
    MIN_CONTENT_HEIGHT,
    terminalRows - CONTENT_CHROME_OVERHEAD,
  )

  for (const q of questions) {
    const hasPreview = q.options.some(opt => opt.preview)

    if (hasPreview) {
      const maxPreviewContentLines = Math.max(
        1,
        maxAllowedHeight - PREVIEW_OVERHEAD,
      )

      let maxPreviewBoxHeight = 0
      for (const opt of q.options) {
        if (opt.preview) {
          const rendered = applyMarkdown(opt.preview, theme, highlight)
          const previewLines = rendered.split('\n')
          const displayedLines = Math.min(
            previewLines.length,
            maxPreviewContentLines,
          )
          maxPreviewBoxHeight = Math.max(
            maxPreviewBoxHeight,
            displayedLines + 2,
          )
          for (const line of previewLines) {
            maxWidth = Math.max(maxWidth, stringWidth(line))
          }
        }
      }
      const rightPanelHeight = maxPreviewBoxHeight + 2
      const leftPanelHeight = q.options.length + 2
      const sideByHeight = Math.max(leftPanelHeight, rightPanelHeight)
      maxHeight = Math.max(maxHeight, sideByHeight + FOOTER_HELP_LINES)
    } else {
      maxHeight = Math.max(maxHeight, q.options.length + 3 + FOOTER_HELP_LINES)
    }
  }

  return {
    globalContentHeight: Math.min(
      Math.max(maxHeight, MIN_CONTENT_HEIGHT),
      maxAllowedHeight,
    ),
    globalContentWidth: Math.max(maxWidth, MIN_CONTENT_WIDTH),
  }
}

export function getPlanFilePathForMode(mode: string): string | undefined {
  return mode === 'plan' ? getPlanFilePath() : undefined
}

export function areAllQuestionsAnswered(
  questions: Question[],
  answers: Record<string, string>,
): boolean {
  return questions.every(q => q?.question && !!answers[q?.question])
}

function formatQuestionsWithAnswers(
  questions: Question[],
  answers: Record<string, string>,
): string {
  return questions
    .map(q => {
      const answer = answers[q.question]
      if (answer) {
        return `- "${q.question}"\n  Answer: ${answer}`
      }
      return `- "${q.question}"\n  (No answer provided)`
    })
    .join('\n')
}

export function buildClarificationFeedback(
  questions: Question[],
  answers: Record<string, string>,
): string {
  const questionsWithAnswers = formatQuestionsWithAnswers(questions, answers)
  return `The user wants to clarify these questions.
   This means they may have additional information, context or questions for you.
   Take their response into account and then reformulate the questions if appropriate.
   Start by asking them what they would like to clarify.

   Questions asked:\n${questionsWithAnswers}`
}

export function buildPlanInterviewFeedback(
  questions: Question[],
  answers: Record<string, string>,
): string {
  const questionsWithAnswers = formatQuestionsWithAnswers(questions, answers)
  return `The user has indicated they have provided enough answers for the plan interview.
Stop asking clarifying questions and proceed to finish the plan with the information you have.

Questions asked and answers provided:\n${questionsWithAnswers}`
}

export function getPastedImageAttachments(
  pastedContentsByQuestion: Record<string, Record<number, PastedContent>>,
): PastedContent[] {
  return Object.values(pastedContentsByQuestion).flatMap(contents =>
    filterImageAttachments(contents),
  )
}

function getQuestionImages(
  pastedContentsByQuestion: Record<string, Record<number, PastedContent>>,
  questionText: string,
): PastedContent[] {
  return filterImageAttachments(pastedContentsByQuestion[questionText] ?? {})
}

export function buildQuestionAnswer({
  questionText,
  label,
  textInput,
  pastedContentsByQuestion,
}: {
  questionText: string
  label: string | string[]
  textInput?: string
  pastedContentsByQuestion: Record<string, Record<number, PastedContent>>
}): string {
  if (Array.isArray(label)) {
    return label.join(', ')
  }
  if (textInput) {
    const questionImages = getQuestionImages(
      pastedContentsByQuestion,
      questionText,
    )
    return questionImages.length > 0
      ? `${textInput} (Image attached)`
      : textInput
  }
  if (label === '__other__') {
    const questionImages = getQuestionImages(
      pastedContentsByQuestion,
      questionText,
    )
    return questionImages.length > 0 ? '(Image attached)' : label
  }
  return label
}

export type QuestionAnnotation = { preview?: string; notes?: string }

export function buildAnswerAnnotations({
  questions,
  answersToSubmit,
  questionStates,
}: {
  questions: Question[]
  answersToSubmit: Record<string, string>
  questionStates: Record<string, QuestionState>
}): Record<string, QuestionAnnotation> {
  const annotations: Record<string, QuestionAnnotation> = {}
  for (const q of questions) {
    const answer = answersToSubmit[q.question]
    const notes = questionStates[q.question]?.textInputValue
    const selectedOption = answer
      ? q.options.find(opt => opt.label === answer)
      : undefined
    const preview = selectedOption?.preview
    if (preview || notes?.trim()) {
      annotations[q.question] = {
        ...(preview && { preview }),
        ...(notes?.trim() && { notes: notes.trim() }),
      }
    }
  }
  return annotations
}

export function buildSubmittedInput({
  input,
  answersToSubmit,
  annotations,
}: {
  input: Record<string, unknown>
  answersToSubmit: Record<string, string>
  annotations: Record<string, QuestionAnnotation>
}): Record<string, unknown> {
  return {
    ...input,
    answers: answersToSubmit,
    ...(Object.keys(annotations).length > 0 && { annotations }),
  }
}

export async function convertImagesToBlocks(
  images: PastedContent[],
): Promise<DomainUserImageBlock[] | undefined> {
  if (images.length === 0) return undefined
  return Promise.all(
    images.map(async img => {
      const block: DomainUserImageBlock = {
        type: 'image',
        source: {
          type: 'base64',
          media_type: (img.mediaType ||
            'image/png') as DomainBase64Source['media_type'],
          data: img.content,
        },
      }
      const resized = await maybeResizeAndDownsampleImageBlock(
        block as Parameters<typeof maybeResizeAndDownsampleImageBlock>[0],
      )
      return resized.block as DomainUserImageBlock
    }),
  )
}

export function getMaxQuestionIndex(
  questions: Question[],
  hideSubmitTab: boolean,
): number {
  return hideSubmitTab ? (questions.length || 1) - 1 : questions.length || 0
}
