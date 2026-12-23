import figures from 'figures'
import React, { useMemo } from 'react'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'
import { Box, Text } from '../../../ink.js'
import type { Question } from '../../../tools/AskUserQuestionTool/AskUserQuestionTool.js'
import {
  computeQuestionTabDisplayTexts,
  isQuestionAnswered,
} from './questionViewModel.js'

type Props = {
  questions: Question[]
  currentQuestionIndex: number
  answers: Record<string, string>
  hideSubmitTab?: boolean
}

export function QuestionNavigationBar({
  questions,
  currentQuestionIndex,
  answers,
  hideSubmitTab = false,
}: Props): React.ReactNode {
  const { columns } = useTerminalSize()

  const tabDisplayTexts = useMemo(
    () =>
      computeQuestionTabDisplayTexts({
        questions,
        currentQuestionIndex,
        columns,
        hideSubmitTab,
      }),
    [questions, currentQuestionIndex, columns, hideSubmitTab],
  )

  const hideArrows = questions.length === 1 && hideSubmitTab

  return (
    <Box flexDirection="row" marginTop={1} marginBottom={1}>
      {!hideArrows && (
        <Text color={currentQuestionIndex === 0 ? 'inactive' : undefined}>
          ←{' '}
        </Text>
      )}
      {questions.map((q: Question, index: number) => {
        const isSelected = index === currentQuestionIndex
        const isAnswered = isQuestionAnswered(q, answers)
        const checkbox = isAnswered ? figures.checkboxOn : figures.checkboxOff
        const displayText =
          tabDisplayTexts[index] || q?.header || `Q${index + 1}`

        return (
          <Box key={q?.question || `question-${index}`}>
            {isSelected ? (
              <Text backgroundColor="permission" color="inverseText">
                {' '}
                {checkbox} {displayText}{' '}
              </Text>
            ) : (
              <Text>
                {' '}
                {checkbox} {displayText}{' '}
              </Text>
            )}
          </Box>
        )
      })}
      {!hideSubmitTab && (
        <Box key="submit">
          {currentQuestionIndex === questions.length ? (
            <Text backgroundColor="permission" color="inverseText">
              {' '}
              {figures.tick} Submit{' '}
            </Text>
          ) : (
            <Text> {figures.tick} Submit </Text>
          )}
        </Box>
      )}
      {!hideArrows && (
        <Text
          color={
            currentQuestionIndex === questions.length ? 'inactive' : undefined
          }
        >
          {' '}
          →
        </Text>
      )}
    </Box>
  )
}
