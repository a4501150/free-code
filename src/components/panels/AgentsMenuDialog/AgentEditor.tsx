/**
 * Host-agnostic agent editor: renders from neutral props — the agent
 * definition and tool pool come in as data, and the post-save
 * store write-back goes out through onAgentUpdated. The REPL host
 * adapter (components/agents/AgentEditor.tsx) wires the callback.
 */

import chalk from 'chalk'
import figures from 'figures'
import * as React from 'react'
import { useCallback, useMemo, useState } from 'react'
import type { KeyboardEvent } from '../../../ink/events/keyboard-event.js'
import { Box, Text } from '../../../ink.js'
import { useKeybinding } from '../../../keybindings/useKeybinding.js'
import type { Tools } from '../../../Tool.js'
import type { AgentColorName } from '../../../tools/AgentTool/agentColorManager.js'
import type { AgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import { ColorPicker } from '../../agents/ColorPicker.js'
import { ModelSelector } from '../../agents/ModelSelector.js'
import { ToolSelector } from '../../agents/ToolSelector.js'
import {
  getAgentEditorSourceLabel,
  openAgentFileInEditor,
  saveAgentChanges,
  type AgentEditorChanges,
  type SaveAgentChanges,
} from './agentEditorModel.js'

export type { AgentEditorChanges } from './agentEditorModel.js'

export type AgentEditorDialogProps = {
  agent: AgentDefinition
  tools: Tools
  onSaved: (message: string) => void
  onBack: () => void
  /**
   * Host-side write-back invoked after the agent file has been updated:
   * the host updates its agent-definitions state for this agent.
   */
  onAgentUpdated: (changes: AgentEditorChanges) => void
}

type EditMode = 'menu' | 'edit-tools' | 'edit-color' | 'edit-model'

export function AgentEditor({
  agent,
  tools,
  onSaved,
  onBack,
  onAgentUpdated,
}: AgentEditorDialogProps): React.ReactNode {
  const [editMode, setEditMode] = useState<EditMode>('menu')
  const [selectedMenuIndex, setSelectedMenuIndex] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [selectedColor, setSelectedColor] = useState<
    AgentColorName | undefined
  >(agent.color as AgentColorName | undefined)

  const handleOpenInEditor = useCallback(async () => {
    const outcome = await openAgentFileInEditor(agent)

    if (!outcome.ok) {
      setError(outcome.message)
    } else {
      onSaved(outcome.message)
    }
  }, [agent, onSaved])

  const handleSave = useCallback(
    async (changes: SaveAgentChanges = {}) => {
      const outcome = await saveAgentChanges({ agent, selectedColor, changes })

      if ('error' in outcome) {
        setError(outcome.error)
        return false
      }
      if (!outcome.changed) {
        return false
      }

      onAgentUpdated(outcome.changes)
      onSaved(`Updated agent: ${chalk.bold(agent.agentType)}`)
      return true
    },
    [agent, selectedColor, onSaved, onAgentUpdated],
  )

  const menuItems = useMemo(
    () => [
      { label: 'Open in editor', action: handleOpenInEditor },
      { label: 'Edit tools', action: () => setEditMode('edit-tools') },
      { label: 'Edit model', action: () => setEditMode('edit-model') },
      { label: 'Edit color', action: () => setEditMode('edit-color') },
    ],
    [handleOpenInEditor],
  )

  const handleEscape = useCallback(() => {
    setError(null)
    if (editMode === 'menu') {
      onBack()
    } else {
      setEditMode('menu')
    }
  }, [editMode, onBack])

  const handleMenuKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'up') {
        e.preventDefault()
        setSelectedMenuIndex(index => Math.max(0, index - 1))
      } else if (e.key === 'down') {
        e.preventDefault()
        setSelectedMenuIndex(index => Math.min(menuItems.length - 1, index + 1))
      } else if (e.key === 'return') {
        e.preventDefault()
        const selectedItem = menuItems[selectedMenuIndex]
        if (selectedItem) {
          void selectedItem.action()
        }
      }
    },
    [menuItems, selectedMenuIndex],
  )

  useKeybinding('confirm:no', handleEscape, { context: 'Confirmation' })

  const renderMenu = (): React.ReactNode => (
    <Box
      flexDirection="column"
      tabIndex={0}
      autoFocus
      onKeyDown={handleMenuKeyDown}
    >
      <Text dimColor>Source: {getAgentEditorSourceLabel(agent)}</Text>

      <Box marginTop={1} flexDirection="column">
        {menuItems.map((item, index) => (
          <Text
            key={item.label}
            color={index === selectedMenuIndex ? 'suggestion' : undefined}
          >
            {index === selectedMenuIndex ? `${figures.pointer} ` : '  '}
            {item.label}
          </Text>
        ))}
      </Box>

      {error && (
        <Box marginTop={1}>
          <Text color="error">{error}</Text>
        </Box>
      )}
    </Box>
  )

  switch (editMode) {
    case 'menu':
      return renderMenu()

    case 'edit-tools':
      return (
        <ToolSelector
          tools={tools}
          initialTools={agent.tools}
          onComplete={async finalTools => {
            setEditMode('menu')
            await handleSave({ tools: finalTools })
          }}
        />
      )

    case 'edit-color':
      return (
        <ColorPicker
          agentName={agent.agentType}
          currentColor={
            selectedColor || (agent.color as AgentColorName) || 'automatic'
          }
          onConfirm={async color => {
            setSelectedColor(color)
            setEditMode('menu')
            await handleSave({ color })
          }}
        />
      )

    case 'edit-model':
      return (
        <ModelSelector
          initialModel={agent.model}
          onComplete={async model => {
            setEditMode('menu')
            await handleSave({ model })
          }}
        />
      )

    default:
      return null
  }
}
