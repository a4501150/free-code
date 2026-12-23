import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { Pane } from '../../components/design-system/Pane.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { BaseText, Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { resolveMobileSession } from './mobileCommandModel.js'

type Status = 'checking' | 'starting' | 'ready' | 'error'

type Props = {
  onDone: () => void
}

function MobileQRCode({ onDone }: Props): React.ReactNode {
  const [status, setStatus] = useState<Status>('checking')
  const [url, setUrl] = useState<string>('')
  const [qrCode, setQrCode] = useState<string>('')
  const [errorMsg, setErrorMsg] = useState<string>('')

  useEffect(() => {
    void (async () => {
      const outcome = await resolveMobileSession(setStatus)

      if (outcome.status === 'ready') {
        setUrl(outcome.url)
        setQrCode(outcome.qrCode)
        setStatus('ready')
      } else {
        setErrorMsg(outcome.message)
        setStatus('error')
      }
    })()
  }, [])

  const handleClose = useCallback(() => {
    onDone()
  }, [onDone])

  useKeybinding('confirm:no', handleClose, { context: 'Confirmation' })

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'q' || (e.ctrl && e.key === 'c')) {
      e.preventDefault()
      onDone()
    }
  }

  if (status === 'checking') {
    return (
      <Pane>
        <Box flexDirection="column" tabIndex={0} autoFocus>
          <Text dimColor>Checking web server status...</Text>
        </Box>
      </Pane>
    )
  }

  if (status === 'starting') {
    return (
      <Pane>
        <Box flexDirection="column" tabIndex={0} autoFocus>
          <Text dimColor>Starting web server and tunnel...</Text>
        </Box>
      </Pane>
    )
  }

  if (status === 'error') {
    return (
      <Pane>
        <Box
          flexDirection="column"
          tabIndex={0}
          autoFocus
          onKeyDown={handleKeyDown}
        >
          <Text color="error">{errorMsg}</Text>
          <Text> </Text>
          <Text dimColor>(esc to close)</Text>
        </Box>
      </Pane>
    )
  }

  const lines = qrCode.split('\n').filter(line => line.length > 0)

  return (
    <Pane>
      <Box
        flexDirection="column"
        tabIndex={0}
        autoFocus
        onKeyDown={handleKeyDown}
      >
        <Text> </Text>
        {lines.map((line, i) => (
          <BaseText key={i} color="#000000" backgroundColor="#ffffff">
            {line}
          </BaseText>
        ))}
        <Text> </Text>
        <Text dimColor>Scan to open the web interface on your phone</Text>
        <Text dimColor>{url}</Text>
        <Text> </Text>
        <Text dimColor>(esc to close)</Text>
      </Box>
    </Pane>
  )
}

export async function call(
  onDone: LocalJSXCommandOnDone,
): Promise<React.ReactNode> {
  return <MobileQRCode onDone={onDone} />
}
