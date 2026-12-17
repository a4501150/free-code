import React, { useEffect, useState } from 'react'
import type { CommandResultDisplay } from '../commands.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- raw input for "any key" dismiss and y/n prompt
import { Box, Text, useInput } from '../ink.js'
import { errorMessage } from '../utils/errors.js'
import { LoadingState } from './design-system/LoadingState.js'
import {
  DESKTOP_DOCS_URL,
  checkDesktopInstall,
  flushSessionForDesktop,
  openCurrentDesktopSession,
  openDesktopDownloadPage,
  shutdownAfterDesktopHandoff,
} from './DesktopHandoffModel.js'

export { getDownloadUrl } from './DesktopHandoffModel.js'

type DesktopHandoffState =
  | 'checking'
  | 'prompt-download'
  | 'flushing'
  | 'opening'
  | 'success'
  | 'error'

type Props = {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}

export function DesktopHandoff({ onDone }: Props): React.ReactNode {
  const [state, setState] = useState<DesktopHandoffState>('checking')
  const [error, setError] = useState<string | null>(null)
  const [downloadMessage, setDownloadMessage] = useState<string>('')

  useInput(input => {
    if (state === 'error') {
      onDone(error ?? 'Unknown error', { display: 'system' })
      return
    }
    if (state === 'prompt-download') {
      if (input === 'y' || input === 'Y') {
        openDesktopDownloadPage()
        onDone(
          `Starting download. Re-run /desktop once you\u2019ve installed the app.\nLearn more at ${DESKTOP_DOCS_URL}`,
          { display: 'system' },
        )
      } else if (input === 'n' || input === 'N') {
        onDone(
          `The desktop app is required for /desktop. Learn more at ${DESKTOP_DOCS_URL}`,
          { display: 'system' },
        )
      }
    }
  })

  useEffect(() => {
    async function performHandoff(): Promise<void> {
      setState('checking')
      const installCheck = await checkDesktopInstall()

      if (installCheck.kind === 'prompt-download') {
        setDownloadMessage(installCheck.message)
        setState('prompt-download')
        return
      }

      // Flush session storage to ensure transcript is fully written
      setState('flushing')
      await flushSessionForDesktop()

      // Uses claude-dev:// scheme in dev mode
      setState('opening')
      const result = await openCurrentDesktopSession()

      if (!result.success) {
        setError(result.error ?? 'Failed to open Claude Desktop')
        setState('error')
        return
      }

      setState('success')

      // Give the user a moment to see the success message
      setTimeout(
        async (onDone: Props['onDone']) => {
          onDone('Session transferred to Claude Desktop', { display: 'system' })
          await shutdownAfterDesktopHandoff()
        },
        500,
        onDone,
      )
    }

    performHandoff().catch(err => {
      setError(errorMessage(err))
      setState('error')
    })
  }, [onDone])

  if (state === 'error') {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text color="error">Error: {error}</Text>
        <Text dimColor>Press any key to continue…</Text>
      </Box>
    )
  }

  if (state === 'prompt-download') {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text>{downloadMessage}</Text>
        <Text>Download now? (y/n)</Text>
      </Box>
    )
  }

  const messages: Record<
    Exclude<DesktopHandoffState, 'error' | 'prompt-download'>,
    string
  > = {
    checking: 'Checking for Claude Desktop…',
    flushing: 'Saving session…',
    opening: 'Opening Claude Desktop…',
    success: 'Opening in Claude Desktop…',
  }

  return <LoadingState message={messages[state]} />
}
