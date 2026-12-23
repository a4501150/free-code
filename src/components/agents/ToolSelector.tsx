import figures from 'figures'
import React, { useCallback, useMemo, useState } from 'react'
import type { Tool, Tools } from 'src/Tool.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import { plural } from '../../utils/stringUtils.js'
import { Divider } from '../design-system/Divider.js'
import {
  areAllToolsSelected,
  expandInitialToolSelection,
  getConfirmedToolSelection,
  getCustomAgentTools,
  getMcpServerBuckets,
  getSelectorToolBuckets,
  getToolSelectionDisplayName,
  getValidSelectedTools,
  isToolGroupFullySelected,
  toggleToolSelection,
  toggleToolsSelection,
} from './toolSelectorModel.js'

type Props = {
  tools: Tools
  initialTools: string[] | undefined
  onComplete: (selectedTools: string[] | undefined) => void
  onCancel?: () => void
}

export function ToolSelector({
  tools,
  initialTools,
  onComplete,
  onCancel,
}: Props): React.ReactNode {
  const customAgentTools = useMemo(() => getCustomAgentTools(tools), [tools])

  const [selectedTools, setSelectedTools] = useState<string[]>(() =>
    expandInitialToolSelection(initialTools, customAgentTools),
  )
  const [focusIndex, setFocusIndex] = useState(0)
  const [showIndividualTools, setShowIndividualTools] = useState(false)

  const validSelectedTools = useMemo(
    () => getValidSelectedTools(selectedTools, customAgentTools),
    [selectedTools, customAgentTools],
  )

  const selectedSet = new Set(validSelectedTools)
  const isAllSelected = areAllToolsSelected(
    validSelectedTools,
    customAgentTools,
  )

  const handleToggleTool = (toolName: string) => {
    if (!toolName) return
    setSelectedTools(current => toggleToolSelection(current, toolName))
  }

  const handleToggleTools = (toolNames: string[], select: boolean) => {
    setSelectedTools(current =>
      toggleToolsSelection(current, toolNames, select),
    )
  }

  const handleConfirm = () => {
    onComplete(getConfirmedToolSelection(validSelectedTools, customAgentTools))
  }

  const bucketConfigs = useMemo(
    () => getSelectorToolBuckets(customAgentTools),
    [customAgentTools],
  )

  const createBucketToggleAction = (bucketTools: Tool[]) => {
    const needsSelection = !isToolGroupFullySelected(bucketTools, selectedSet)

    return () => {
      const toolNames = bucketTools.map(t => t.name)
      handleToggleTools(toolNames, needsSelection)
    }
  }

  const navigableItems: Array<{
    id: string
    label: string
    action: () => void
    isContinue?: boolean
    isToggle?: boolean
    isHeader?: boolean
  }> = []

  navigableItems.push({
    id: 'continue',
    label: 'Continue',
    action: handleConfirm,
    isContinue: true,
  })

  navigableItems.push({
    id: 'bucket-all',
    label: `${isAllSelected ? figures.checkboxOn : figures.checkboxOff} All tools`,
    action: () => {
      const allToolNames = customAgentTools.map(t => t.name)
      handleToggleTools(allToolNames, !isAllSelected)
    },
  })

  bucketConfigs.forEach(({ id, name, tools: bucketTools }) => {
    const isFullySelected = isToolGroupFullySelected(bucketTools, selectedSet)

    navigableItems.push({
      id,
      label: `${isFullySelected ? figures.checkboxOn : figures.checkboxOff} ${name}`,
      action: createBucketToggleAction(bucketTools),
    })
  })

  const toggleButtonIndex = navigableItems.length
  navigableItems.push({
    id: 'toggle-individual',
    label: showIndividualTools
      ? 'Hide advanced options'
      : 'Show advanced options',
    action: () => {
      setShowIndividualTools(!showIndividualTools)
      if (showIndividualTools && focusIndex > toggleButtonIndex) {
        setFocusIndex(toggleButtonIndex)
      }
    },
    isToggle: true,
  })

  const mcpServerBuckets = useMemo(
    () => getMcpServerBuckets(customAgentTools),
    [customAgentTools],
  )

  if (showIndividualTools) {
    if (mcpServerBuckets.length > 0) {
      navigableItems.push({
        id: 'mcp-servers-header',
        label: 'MCP Servers:',
        action: () => {},
        isHeader: true,
      })

      mcpServerBuckets.forEach(({ serverName, tools: serverTools }) => {
        const isFullySelected = isToolGroupFullySelected(
          serverTools,
          selectedSet,
        )

        navigableItems.push({
          id: `mcp-server-${serverName}`,
          label: `${isFullySelected ? figures.checkboxOn : figures.checkboxOff} ${serverName} (${serverTools.length} ${plural(serverTools.length, 'tool')})`,
          action: () => {
            const toolNames = serverTools.map(t => t.name)
            handleToggleTools(toolNames, !isFullySelected)
          },
        })
      })

      navigableItems.push({
        id: 'tools-header',
        label: 'Individual Tools:',
        action: () => {},
        isHeader: true,
      })
    }

    customAgentTools.forEach(tool => {
      const displayName = getToolSelectionDisplayName(tool)

      navigableItems.push({
        id: `tool-${tool.name}`,
        label: `${selectedSet.has(tool.name) ? figures.checkboxOn : figures.checkboxOff} ${displayName}`,
        action: () => handleToggleTool(tool.name),
      })
    })
  }

  const handleCancel = useCallback(() => {
    if (onCancel) {
      onCancel()
    } else {
      onComplete(initialTools)
    }
  }, [onCancel, onComplete, initialTools])

  useKeybinding('confirm:no', handleCancel, { context: 'Confirmation' })

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'return') {
      e.preventDefault()
      const item = navigableItems[focusIndex]
      if (item && !item.isHeader) {
        item.action()
      }
    } else if (e.key === 'up') {
      e.preventDefault()
      let newIndex = focusIndex - 1
      while (newIndex > 0 && navigableItems[newIndex]?.isHeader) {
        newIndex--
      }
      setFocusIndex(Math.max(0, newIndex))
    } else if (e.key === 'down') {
      e.preventDefault()
      let newIndex = focusIndex + 1
      while (
        newIndex < navigableItems.length - 1 &&
        navigableItems[newIndex]?.isHeader
      ) {
        newIndex++
      }
      setFocusIndex(Math.min(navigableItems.length - 1, newIndex))
    }
  }

  return (
    <Box
      flexDirection="column"
      marginTop={1}
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <Text
        color={focusIndex === 0 ? 'suggestion' : undefined}
        bold={focusIndex === 0}
      >
        {focusIndex === 0 ? `${figures.pointer} ` : '  '}[ Continue ]
      </Text>

      <Divider width={40} />

      {navigableItems.slice(1).map((item, index) => {
        const isCurrentlyFocused = index + 1 === focusIndex
        const isToggleButton = item.isToggle
        const isHeader = item.isHeader

        return (
          <React.Fragment key={item.id}>
            {isToggleButton && <Divider width={40} />}

            {isHeader && index > 0 && <Box marginTop={1} />}

            <Text
              color={
                isHeader
                  ? undefined
                  : isCurrentlyFocused
                    ? 'suggestion'
                    : undefined
              }
              dimColor={isHeader}
              bold={isToggleButton && isCurrentlyFocused}
            >
              {isHeader
                ? ''
                : isCurrentlyFocused
                  ? `${figures.pointer} `
                  : '  '}
              {isToggleButton ? `[ ${item.label} ]` : item.label}
            </Text>
          </React.Fragment>
        )
      })}

      <Box marginTop={1} flexDirection="column">
        <Text dimColor>
          {isAllSelected
            ? 'All tools selected'
            : `${selectedSet.size} of ${customAgentTools.length} tools selected`}
        </Text>
      </Box>
    </Box>
  )
}
