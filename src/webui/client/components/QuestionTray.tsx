import { useState } from 'react'
import type { WebPermissionRequest } from '../../protocol/attachSchemas.js'
import {
  areQuestionsComplete,
  buildQuestionsSubmission,
  getAnswerForQuestion,
  OTHER,
  parseQuestions,
  resolveQuestions,
  toggleQuestionLabel,
  updateQuestionOther,
  type Answer,
  type Question,
} from '../questionTrayModel.js'

export { parseQuestions, serializeAnswer } from '../questionTrayModel.js'

/**
 * The browser surface for AskUserQuestion.
 *
 * The tool always asks, and the terminal answers it by allowing with an
 * enriched input rather than by returning a boolean. This sends the same shape,
 * so `AskUserQuestionTool.call()` receives real answers instead of the empty
 * record a bare allow leaves behind.
 */

export function QuestionTray({
  request,
  queued,
  onAnswer,
  onCancel,
}: {
  request: WebPermissionRequest
  queued: number
  onAnswer(updatedInput: Record<string, unknown>): void
  onCancel(): void
}): React.ReactElement {
  const questions = parseQuestions(request.input)
  const [answers, setAnswers] = useState<Record<string, Answer>>({})

  function answerFor(question: Question): Answer {
    return getAnswerForQuestion(answers, question)
  }

  function choose(question: Question, label: string): void {
    setAnswers(current => ({
      ...current,
      [question.question]: toggleQuestionLabel(
        question,
        getAnswerForQuestion(current, question),
        label,
      ),
    }))
  }

  function setOther(question: Question, text: string): void {
    setAnswers(current => ({
      ...current,
      [question.question]: updateQuestionOther(
        getAnswerForQuestion(current, question),
        text,
      ),
    }))
  }

  const resolved = resolveQuestions(questions, answers)
  const complete = areQuestionsComplete(resolved)

  function submit(): void {
    onAnswer(buildQuestionsSubmission(request.input, resolved))
  }

  return (
    <section className="tray" role="alertdialog" aria-label="Question">
      <header className="tray__head">
        <span className="tray__tool">question</span>
        {queued > 1 ? (
          <span className="tray__queued">+{queued - 1} waiting</span>
        ) : null}
      </header>

      {questions.map(question => {
        const answer = answerFor(question)
        const otherPicked = answer.labels.includes(OTHER)
        return (
          <div className="question" key={question.question}>
            <span className="question__header">{question.header}</span>
            <p className="question__text">{question.question}</p>
            <ul className="question__options">
              {question.options.map(option => {
                const picked = answer.labels.includes(option.label)
                return (
                  <li key={option.label}>
                    <button
                      type="button"
                      className={`question__option ${picked ? 'is-picked' : ''}`}
                      onClick={() => choose(question, option.label)}
                    >
                      <span className="question__label">{option.label}</span>
                      <span className="question__desc">
                        {option.description}
                      </span>
                    </button>
                    {picked && option.preview ? (
                      <pre className="question__preview">{option.preview}</pre>
                    ) : null}
                  </li>
                )
              })}
              <li>
                <button
                  type="button"
                  className={`question__option ${otherPicked ? 'is-picked' : ''}`}
                  onClick={() => choose(question, OTHER)}
                >
                  <span className="question__label">{OTHER}</span>
                </button>
                {otherPicked ? (
                  <input
                    className="question__other"
                    value={answer.other}
                    placeholder="Your answer"
                    onChange={event => setOther(question, event.target.value)}
                  />
                ) : null}
              </li>
            </ul>
          </div>
        )
      })}

      <div className="tray__actions">
        <button type="button" className="btn btn--deny" onClick={onCancel}>
          cancel
        </button>
        <button
          type="button"
          className="btn btn--allow"
          onClick={submit}
          disabled={!complete}
        >
          submit
        </button>
      </div>
    </section>
  )
}
