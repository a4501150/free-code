import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { ConfigurableShortcutHint } from '../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../components/design-system/Byline.js'
import { KeyboardShortcutHint } from '../../components/design-system/KeyboardShortcutHint.js'
import { Spinner } from '../../components/Spinner.js'
import TextInput from '../../components/TextInput.js'
import { Box, Text } from '../../ink.js'
import { addMarketplaceFromInput } from './marketplaceCommandModel.js'
import type { ViewState } from './types.js'

type Props = {
  inputValue: string
  setInputValue: (value: string) => void
  cursorOffset: number
  setCursorOffset: (offset: number) => void
  error: string | null
  setError: (error: string | null) => void
  result: string | null
  setResult: (result: string | null) => void
  setViewState: (state: ViewState) => void
  onAddComplete?: () => void | Promise<void>
  cliMode?: boolean
}

export function AddMarketplace({
  inputValue,
  setInputValue,
  cursorOffset,
  setCursorOffset,
  error,
  setError,
  result,
  setResult,
  setViewState,
  onAddComplete,
  cliMode = false,
}: Props): React.ReactNode {
  const hasAttemptedAutoAdd = useRef(false)
  const [isLoading, setLoading] = useState(false)
  const [progressMessage, setProgressMessage] = useState<string>('')

  const handleAdd = async () => {
    const input = inputValue.trim()
    if (!input) {
      setError('Please enter a marketplace source')
      return
    }

    setError(null)
    setLoading(true)
    setProgressMessage('')

    const outcome = await addMarketplaceFromInput(input, setProgressMessage)
    if (!outcome.ok) {
      setError(outcome.message)
      setProgressMessage('')
      setLoading(false)
      if (cliMode) {
        setResult(`Error: ${outcome.message}`)
      } else {
        setResult(null)
      }
      return
    }

    if (onAddComplete) {
      await onAddComplete()
    }

    setProgressMessage('')
    setLoading(false)

    if (cliMode) {
      setResult(`Successfully added marketplace: ${outcome.name}`)
    } else {
      setViewState({
        type: 'browse-marketplace',
        targetMarketplace: outcome.name,
      })
    }
  }

  useEffect(() => {
    if (inputValue && !hasAttemptedAutoAdd.current && !error && !result) {
      hasAttemptedAutoAdd.current = true
      void handleAdd()
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional
  }, [])

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" paddingX={1} borderStyle="round">
        <Box marginBottom={1}>
          <Text bold>Add Marketplace</Text>
        </Box>
        <Box flexDirection="column">
          <Text>Enter marketplace source:</Text>
          <Text dimColor>Examples:</Text>
          <Text dimColor> · owner/repo (GitHub)</Text>
          <Text dimColor> · git@github.com:owner/repo.git (SSH)</Text>
          <Text dimColor> · https://example.com/marketplace.json</Text>
          <Text dimColor> · ./path/to/marketplace</Text>
          <Box marginTop={1}>
            <TextInput
              value={inputValue}
              onChange={setInputValue}
              onSubmit={handleAdd}
              columns={80}
              cursorOffset={cursorOffset}
              onChangeCursorOffset={setCursorOffset}
              focus
              showCursor
            />
          </Box>
        </Box>
        {isLoading && (
          <Box marginTop={1}>
            <Spinner />
            <Text>
              {progressMessage || 'Adding marketplace to configuration…'}
            </Text>
          </Box>
        )}
        {error && (
          <Box marginTop={1}>
            <Text color="error">{error}</Text>
          </Box>
        )}
        {result && (
          <Box marginTop={1}>
            <Text>{result}</Text>
          </Box>
        )}
      </Box>
      <Box marginLeft={3}>
        <Text dimColor italic>
          <Byline>
            <KeyboardShortcutHint shortcut="Enter" action="add" />
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Settings"
              description="cancel"
            />
          </Byline>
        </Text>
      </Box>
    </Box>
  )
}
