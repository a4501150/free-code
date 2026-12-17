import figures from 'figures'
import type { OptionWithDescription } from '../../CustomSelect/index.js'
import type {
  Question,
  QuestionOption,
} from '../../../tools/AskUserQuestionTool/AskUserQuestionTool.js'
import { getExternalEditor } from '../../../utils/editor.js'
import { truncateToWidth } from '../../../utils/format.js'
import { toIDEDisplayName } from '../../../utils/ide.js'
import { stringWidth } from '../../../ink/stringWidth.js'
import type { QuestionState } from './use-multiple-choice-state.js'

export function getExternalEditorDisplayName(): string | null {
  const editor = getExternalEditor()
  return editor ? toIDEDisplayName(editor) : null
}

export function buildQuestionTextOptions(
  question: Question,
): OptionWithDescription<string>[] {
  return question.options.map((opt: QuestionOption) => ({
    type: 'text' as const,
    value: opt.label,
    label: opt.label,
    description: opt.description,
  }))
}

export function getOtherOptionPlaceholder(question: Question): string {
  return question.multiSelect ? 'Type something' : 'Type something.'
}

export function buildMultiSelectFinalValues(
  values: string[],
  textInput: string | undefined,
): string[] {
  return values
    .filter(v => v !== '__other__')
    .concat(textInput ? [textInput] : [])
}

export function hasPreviewOption(question: Question): boolean {
  return !question.multiSelect && question.options.some(opt => opt.preview)
}

export function getQuestionTabHeaders(questions: Question[]): string[] {
  return questions.map(
    (q: Question, index: number) => q?.header || `Q${index + 1}`,
  )
}

export function computeQuestionTabDisplayTexts({
  questions,
  currentQuestionIndex,
  columns,
  hideSubmitTab,
}: {
  questions: Question[]
  currentQuestionIndex: number
  columns: number
  hideSubmitTab: boolean
}): string[] {
  const leftArrow = '← '
  const rightArrow = ' →'
  const submitText = hideSubmitTab ? '' : ` ${figures.tick} Submit `
  const checkboxWidth = 2 // checkbox + space
  const paddingPerTab = 2 // space before and after each tab text

  const fixedWidth =
    stringWidth(leftArrow) + stringWidth(rightArrow) + stringWidth(submitText)

  const availableForTabs = columns - fixedWidth

  if (availableForTabs <= 0) {
    return questions.map((q: Question, index: number) => {
      const header = q?.header || `Q${index + 1}`
      return index === currentQuestionIndex ? header.slice(0, 3) : ''
    })
  }

  const tabHeaders = getQuestionTabHeaders(questions)
  const idealWidths = tabHeaders.map(
    header => checkboxWidth + paddingPerTab + stringWidth(header),
  )

  const totalIdealWidth = idealWidths.reduce((sum, w) => sum + w, 0)

  if (totalIdealWidth <= availableForTabs) {
    return tabHeaders
  }

  const currentHeader = tabHeaders[currentQuestionIndex] || ''
  const currentIdealWidth =
    checkboxWidth + paddingPerTab + stringWidth(currentHeader)

  const minWidthPerTab = checkboxWidth + paddingPerTab + 2 // "X…"

  const currentTabWidth = Math.min(currentIdealWidth, availableForTabs / 2)
  const remainingWidth = availableForTabs - currentTabWidth

  const otherTabCount = questions.length - 1
  const widthPerOtherTab = Math.max(
    minWidthPerTab,
    Math.floor(remainingWidth / Math.max(otherTabCount, 1)),
  )

  return tabHeaders.map((header, index) => {
    if (index === currentQuestionIndex) {
      const maxTextWidth = currentTabWidth - checkboxWidth - paddingPerTab
      return truncateToWidth(header, maxTextWidth)
    } else {
      const maxTextWidth = widthPerOtherTab - checkboxWidth - paddingPerTab
      return truncateToWidth(header, maxTextWidth)
    }
  })
}

export function isQuestionAnswered(
  question: Question,
  answers: Record<string, string>,
): boolean {
  return !!(question?.question && answers[question.question])
}

export function getQuestionStateTextInput(
  questionStates: Record<string, QuestionState>,
  questionText: string,
): string | undefined {
  return questionStates[questionText]?.textInputValue
}
