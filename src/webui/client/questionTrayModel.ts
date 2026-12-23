export type Option = { label: string; description: string; preview?: string }
export type Question = {
  question: string
  header: string
  options: Option[]
  multiSelect?: boolean
}

/** The free-text row the terminal always appends. */
export const OTHER = 'Other'

export type Answer = { labels: string[]; other: string }

export function parseQuestions(input: Record<string, unknown>): Question[] {
  const raw = input.questions
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (entry): entry is Question =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as Question).question === 'string' &&
      Array.isArray((entry as Question).options),
  )
}

/**
 * Serializes one answer the way the terminal does: a label, several labels
 * joined by a comma, or the typed text.
 */
export function serializeAnswer(question: Question, answer: Answer): string {
  if (answer.labels.includes(OTHER)) return answer.other.trim()
  return question.multiSelect
    ? answer.labels.join(', ')
    : (answer.labels[0] ?? '')
}

export function getAnswerForQuestion(
  answers: Record<string, Answer>,
  question: Question,
): Answer {
  return answers[question.question] ?? { labels: [], other: '' }
}

export function toggleQuestionLabel(
  question: Question,
  existing: Answer,
  label: string,
): Answer {
  const has = existing.labels.includes(label)
  // Multi-select toggles. Anything else replaces, including Other, which
  // must not sit alongside a real option.
  const labels = question.multiSelect
    ? has
      ? existing.labels.filter(l => l !== label)
      : [...existing.labels, label]
    : [label]
  return { ...existing, labels }
}

export function updateQuestionOther(existing: Answer, text: string): Answer {
  return { ...existing, other: text }
}

export type ResolvedQuestion = { question: Question; text: string }

export function resolveQuestions(
  questions: Question[],
  answers: Record<string, Answer>,
): ResolvedQuestion[] {
  return questions.map(question => ({
    question,
    text: serializeAnswer(question, getAnswerForQuestion(answers, question)),
  }))
}

export function areQuestionsComplete(resolved: ResolvedQuestion[]): boolean {
  return resolved.length > 0 && resolved.every(entry => entry.text.length > 0)
}

export function buildQuestionsSubmission(
  input: Record<string, unknown>,
  resolved: ResolvedQuestion[],
): Record<string, unknown> {
  const answered: Record<string, string> = {}
  const annotations: Record<string, { preview?: string }> = {}
  for (const { question, text } of resolved) {
    answered[question.question] = text
    const chosen = question.options.find(option => option.label === text)
    if (chosen?.preview)
      annotations[question.question] = {
        preview: chosen.preview,
      }
  }
  return {
    ...input,
    answers: answered,
    ...(Object.keys(annotations).length ? { annotations } : {}),
  }
}
