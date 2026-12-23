/**
 * Host-agnostic stdio MCP server menu: renders from the server row plus the
 * raw MCP commands/resources arrays, and reaches the connection manager
 * through the onReconnect/onToggleEnabled callbacks. The host adapter
 * (components/mcp/MCPStdioServerMenu.tsx) reads AppState and wires them.
 */

import figures from 'figures'
import React, { useState } from 'react'
import type { Command, CommandResultDisplay } from '../../../commands.js'
import { useExitOnCtrlCDWithKeybindings } from '../../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, color, Text, useTheme } from '../../../ink.js'
import type { McpActions } from '../../../services/mcp/mcpActions.js'
import type { ServerResource } from '../../../services/mcp/types.js'
import { capitalize } from '../../../utils/stringUtils.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Select } from '../../CustomSelect/index.js'
import { Byline } from '../../design-system/Byline.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import { Spinner } from '../../Spinner.js'
import { CapabilitiesSection } from '../../mcp/CapabilitiesSection.js'
import type { StdioServerInfo } from '../../mcp/types.js'
import { handleReconnectError } from '../../mcp/utils/reconnectHelpers.js'
import {
  buildStdioServerMenuOptions,
  countServerPrompts,
  formatReconnectResultMessage,
  getMcpServerStatusKind,
  getStdioServerConfigLocationLabel,
  toggleMcpServerEnabled,
} from './mcpServerMenuModel.js'

type Props = {
  server: StdioServerInfo
  serverToolsCount: number
  commands: Command[]
  resources: Record<string, ServerResource[]>
  onReconnect: McpActions['reconnectMcpServer']
  onToggleEnabled: McpActions['toggleMcpServer']
  onViewTools: () => void
  onCancel: () => void
  onComplete: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  borderless?: boolean
}

export function MCPStdioServerMenu({
  server,
  serverToolsCount,
  commands,
  resources,
  onReconnect,
  onToggleEnabled,
  onViewTools,
  onCancel,
  onComplete,
  borderless = false,
}: Props): React.ReactNode {
  const [theme] = useTheme()
  const exitState = useExitOnCtrlCDWithKeybindings()
  const [isReconnecting, setIsReconnecting] = useState(false)

  const handleToggleEnabled = React.useCallback(async () => {
    // Return to the server list so user can continue managing other servers
    await toggleMcpServerEnabled({
      server,
      onToggleEnabled,
      onCancel,
      onComplete,
    })
  }, [server, onToggleEnabled, onCancel, onComplete])

  const capitalizedServerName = capitalize(String(server.name))

  // Count MCP prompts for this server (skills are shown in /skills, not here)
  const serverCommandsCount = countServerPrompts(commands, server.name)

  const menuOptions = buildStdioServerMenuOptions(server, serverToolsCount)
  const statusKind = getMcpServerStatusKind(server.client)

  if (isReconnecting) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text color="text">
          Reconnecting to <Text bold>{server.name}</Text>
        </Text>
        <Box>
          <Spinner />
          <Text> Restarting MCP server process</Text>
        </Box>
        <Text dimColor>This may take a few moments.</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box
        flexDirection="column"
        paddingX={1}
        borderStyle={borderless ? undefined : 'round'}
      >
        <Box marginBottom={1}>
          <Text bold>{capitalizedServerName} MCP Server</Text>
        </Box>

        <Box flexDirection="column" gap={0}>
          <Box>
            <Text bold>Status: </Text>
            {statusKind === 'disabled' ? (
              <Text>{color('inactive', theme)(figures.radioOff)} disabled</Text>
            ) : statusKind === 'connected' ? (
              <Text>{color('success', theme)(figures.tick)} connected</Text>
            ) : statusKind === 'pending' ? (
              <>
                <Text dimColor>{figures.radioOff}</Text>
                <Text> connecting…</Text>
              </>
            ) : (
              <Text>{color('error', theme)(figures.cross)} failed</Text>
            )}
          </Box>

          <Box>
            <Text bold>Command: </Text>
            <Text dimColor>{server.config.command}</Text>
          </Box>

          {server.config.args && server.config.args.length > 0 && (
            <Box>
              <Text bold>Args: </Text>
              <Text dimColor>{server.config.args.join(' ')}</Text>
            </Box>
          )}

          <Box>
            <Text bold>Config location: </Text>
            <Text dimColor>
              {getStdioServerConfigLocationLabel(server.name)}
            </Text>
          </Box>

          {statusKind === 'connected' && (
            <CapabilitiesSection
              serverToolsCount={serverToolsCount}
              serverPromptsCount={serverCommandsCount}
              serverResourcesCount={resources[server.name]?.length || 0}
            />
          )}

          {statusKind === 'connected' && serverToolsCount > 0 && (
            <Box>
              <Text bold>Tools: </Text>
              <Text dimColor>{serverToolsCount} tools</Text>
            </Box>
          )}
        </Box>

        {menuOptions.length > 0 && (
          <Box marginTop={1}>
            <Select
              options={menuOptions}
              onChange={async value => {
                if (value === 'tools') {
                  onViewTools()
                } else if (value === 'reconnectMcpServer') {
                  setIsReconnecting(true)
                  try {
                    const result = await onReconnect(server.name)
                    onComplete?.(
                      formatReconnectResultMessage(result, server.name),
                    )
                  } catch (err) {
                    onComplete?.(handleReconnectError(err, server.name))
                  } finally {
                    setIsReconnecting(false)
                  }
                } else if (value === 'toggle-enabled') {
                  await handleToggleEnabled()
                } else if (value === 'back') {
                  onCancel()
                }
              }}
              onCancel={onCancel}
            />
          </Box>
        )}
      </Box>

      <Box marginTop={1}>
        <Text dimColor italic>
          {exitState.pending ? (
            <>Press {exitState.keyName} again to exit</>
          ) : (
            <Byline>
              <KeyboardShortcutHint shortcut="↑↓" action="navigate" />
              <KeyboardShortcutHint shortcut="Enter" action="select" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="back"
              />
            </Byline>
          )}
        </Text>
      </Box>
    </Box>
  )
}
