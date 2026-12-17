import * as React from 'react'
import { use, useEffect, useMemo, useState } from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../../ink.js'
import { useKeybinding } from '../../../keybindings/useKeybinding.js'
import { Select } from '../../CustomSelect/index.js'
import { ListItem } from '../../design-system/ListItem.js'
import {
  formatDreamStatus,
  getInitialMemoryToggleState,
  loadLastDreamAt,
  loadMemoryDialogOptions,
  OPEN_FOLDER_PREFIX,
  openMemoryFolder,
  resolveInitialMemoryPath,
  setAutoDreamPreference,
  setAutoMemoryPreference,
  setSessionMemoryPreference,
  type MemoryDialogAgent,
} from './memoryDialogModel.js'

let lastSelectedPath: string | undefined

export type { MemoryDialogAgent } from './memoryDialogModel.js'

export type MemoryFileSelectorProps = {
  onSelect: (path: string) => void
  onCancel: () => void
  /** Active agent definitions — the host reads them from its own store. */
  agentDefinitions: { activeAgents: MemoryDialogAgent[] }
  /**
   * Whether a dream task is running in this session — the host derives this
   * from its live task state; the panel falls back to the cross-process lock
   * mtime for the rest of the status line.
   */
  isDreamRunning: boolean
}

export function MemoryFileSelector({
  onSelect,
  onCancel,
  agentDefinitions,
  isDreamRunning,
}: MemoryFileSelectorProps): React.ReactNode {
  const optionsPromise = useMemo(
    () => loadMemoryDialogOptions(agentDefinitions),
    [agentDefinitions],
  )
  const memoryOptions = use(optionsPromise)

  const initialPath = resolveInitialMemoryPath(memoryOptions, lastSelectedPath)

  // Toggle state (local copy of settings so the UI updates immediately)
  const [initialToggleState] = useState(getInitialMemoryToggleState)
  const [autoMemoryOn, setAutoMemoryOn] = useState(
    initialToggleState.autoMemoryOn,
  )
  const [sessionMemoryOn, setSessionMemoryOn] = useState(
    initialToggleState.sessionMemoryOn,
  )
  const [autoDreamOn, setAutoDreamOn] = useState(initialToggleState.autoDreamOn)
  const showDreamRow = initialToggleState.showDreamRow

  const [lastDreamAt, setLastDreamAt] = useState<number | null>(null)
  useEffect(() => {
    if (!showDreamRow) return
    void loadLastDreamAt().then(setLastDreamAt)
  }, [showDreamRow, isDreamRunning])

  const dreamStatus = formatDreamStatus(isDreamRunning, lastDreamAt)

  // null = Select has focus, 0 = auto-memory, 1 = session-memory,
  // 2 = auto-dream (if showDreamRow)
  const [focusedToggle, setFocusedToggle] = useState<number | null>(null)
  const toggleFocused = focusedToggle !== null
  const lastToggleIndex = showDreamRow ? 2 : 1

  function handleToggleAutoMemory(): void {
    const newValue = !autoMemoryOn
    setAutoMemoryPreference(newValue)
    setAutoMemoryOn(newValue)
  }

  function handleToggleSessionMemory(): void {
    const newValue = !sessionMemoryOn
    setSessionMemoryPreference(newValue)
    setSessionMemoryOn(newValue)
  }

  function handleToggleAutoDream(): void {
    const newValue = !autoDreamOn
    setAutoDreamPreference(newValue)
    setAutoDreamOn(newValue)
  }

  useExitOnCtrlCDWithKeybindings()

  useKeybinding('confirm:no', onCancel, { context: 'Confirmation' })

  useKeybinding(
    'confirm:yes',
    () => {
      if (focusedToggle === 0) handleToggleAutoMemory()
      else if (focusedToggle === 1) handleToggleSessionMemory()
      else if (focusedToggle === 2) handleToggleAutoDream()
    },
    { context: 'Confirmation', isActive: toggleFocused },
  )
  useKeybinding(
    'select:next',
    () => {
      setFocusedToggle(prev =>
        prev !== null && prev < lastToggleIndex ? prev + 1 : null,
      )
    },
    { context: 'Select', isActive: toggleFocused },
  )
  useKeybinding(
    'select:previous',
    () => {
      setFocusedToggle(prev => (prev !== null && prev > 0 ? prev - 1 : prev))
    },
    { context: 'Select', isActive: toggleFocused },
  )

  return (
    <Box flexDirection="column" width="100%">
      <Box flexDirection="column" marginBottom={1}>
        <ListItem isFocused={focusedToggle === 0}>
          <Text>Auto-memory: {autoMemoryOn ? 'on' : 'off'}</Text>
        </ListItem>
        <ListItem isFocused={focusedToggle === 1}>
          <Text>Session memory: {sessionMemoryOn ? 'on' : 'off'}</Text>
        </ListItem>
        {showDreamRow && (
          <ListItem isFocused={focusedToggle === 2} styled={false}>
            <Text color={focusedToggle === 2 ? 'suggestion' : undefined}>
              Auto-dream: {autoDreamOn ? 'on' : 'off'}
              {dreamStatus && <Text dimColor> · {dreamStatus}</Text>}
              {!isDreamRunning && autoDreamOn && (
                <Text dimColor> · /dream to run</Text>
              )}
            </Text>
          </ListItem>
        )}
      </Box>

      <Select
        defaultFocusValue={initialPath}
        options={memoryOptions}
        isDisabled={toggleFocused}
        onChange={value => {
          if (value.startsWith(OPEN_FOLDER_PREFIX)) {
            const folderPath = value.slice(OPEN_FOLDER_PREFIX.length)
            void openMemoryFolder(folderPath)
            return
          }
          lastSelectedPath = value
          onSelect(value)
        }}
        onCancel={onCancel}
        onUpFromFirstItem={() => setFocusedToggle(lastToggleIndex)}
      />
    </Box>
  )
}
