import React from 'react'
import { KeyboardShortcutHint } from '../../components/design-system/KeyboardShortcutHint.js'
import { MessageResponse } from '../../components/MessageResponse.js'
import { OutputLine } from '../../components/shell/OutputLine.js'
import { ShellTimeDisplay } from '../../components/shell/ShellTimeDisplay.js'
import { Box, Text } from '../../ink.js'
import { BACKGROUND_TASK_NUDGE } from '../../utils/task/backgroundNudge.js'
import type { Out as BashOut } from './BashTool.js'

type Props = {
  content: Omit<BashOut, 'interrupted'>
  verbose: boolean
  timeoutMs?: number
}

// Pattern to match "Shell cwd was reset to <path>" message
// Use (?:^|\n) to match either start of string or after a newline
const SHELL_CWD_RESET_PATTERN = /(?:^|\n)(Shell cwd was reset to .+)$/

/**
 * Extracts the "Shell cwd was reset" warning message from stderr
 * Returns the cleaned stderr and the warning message separately
 */
function extractCwdResetWarning(stderr: string): {
  cleanedStderr: string
  cwdResetWarning: string | null
} {
  const match = stderr.match(SHELL_CWD_RESET_PATTERN)
  if (!match) {
    return { cleanedStderr: stderr, cwdResetWarning: null }
  }

  // Extract the warning message from capture group 1
  const cwdResetWarning = match[1] ?? null
  // Remove the warning from stderr (replace the full match)
  const cleanedStderr = stderr.replace(SHELL_CWD_RESET_PATTERN, '').trim()

  return { cleanedStderr, cwdResetWarning }
}

export default function BashToolResultMessage({
  content: {
    stdout = '',
    stderr: stderrProp = '',
    isImage,
    returnCodeInterpretation,
    noOutputExpected,
    backgroundTaskId,
    waitNudgeText,
    outputPath,
    uiFullStdout,
  },
  verbose,
  timeoutMs,
}: Props): React.ReactNode {
  // Extract "Shell cwd was reset" warning to render it with warning color instead of error
  const { cleanedStderr: stderr, cwdResetWarning } =
    extractCwdResetWarning(stderrProp)

  // If this is an image, we don't want to truncate it in the UI
  if (isImage) {
    return (
      <MessageResponse height={1}>
        <Text dimColor>[Image data detected and sent to Claude]</Text>
      </MessageResponse>
    )
  }

  // The model's inline stdout is the window/filter it asked for; show the
  // human the unfiltered capture when call() fetched it.
  const displayStdout = uiFullStdout ?? stdout

  return (
    <Box flexDirection="column">
      {displayStdout !== '' ? (
        <OutputLine content={displayStdout} verbose={verbose} />
      ) : null}
      {stderr.trim() !== '' ? (
        <OutputLine content={stderr} verbose={verbose} isError />
      ) : null}
      {cwdResetWarning ? (
        <MessageResponse>
          <Text dimColor>{cwdResetWarning}</Text>
        </MessageResponse>
      ) : null}
      {waitNudgeText ? (
        <MessageResponse>
          <Text dimColor>{waitNudgeText}</Text>
        </MessageResponse>
      ) : null}
      {outputPath && !backgroundTaskId ? (
        // What the model was told in its header line, shown to the human
        // too: the file holding the complete, unfiltered stream.
        <MessageResponse>
          <Box flexDirection="column">
            <Text dimColor>[full output: {outputPath}]</Text>
            {uiFullStdout !== undefined ? (
              <Text dimColor>
                Showing the complete capture — the model's inline view had the
                trailing tail/head/grep window applied.
              </Text>
            ) : null}
          </Box>
        </MessageResponse>
      ) : null}
      {displayStdout === '' && stderr.trim() === '' && !cwdResetWarning ? (
        backgroundTaskId ? (
          // The model's own nudge from the tool_result, shown verbatim so
          // the user sees exactly what the model was told (same contract
          // as the waitNudgeText row above).
          <MessageResponse>
            <Box flexDirection="column">
              <Text dimColor>
                Running in the background{' '}
                <KeyboardShortcutHint shortcut="↓" action="manage" parens />
              </Text>
              <Text dimColor>{BACKGROUND_TASK_NUDGE}</Text>
            </Box>
          </MessageResponse>
        ) : (
          <MessageResponse height={1}>
            <Text dimColor>
              {returnCodeInterpretation ||
                (noOutputExpected ? 'Done' : '(No output)')}
            </Text>
          </MessageResponse>
        )
      ) : null}
      {timeoutMs && (
        <MessageResponse>
          <ShellTimeDisplay timeoutMs={timeoutMs} />
        </MessageResponse>
      )}
    </Box>
  )
}
