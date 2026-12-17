/**
 * Host-agnostic MCP tool list: the server row and the raw MCP tool array
 * come in as data — the host adapter (components/mcp/MCPToolListView.tsx)
 * reads mcp.tools from AppState.
 */

import React from 'react'
import { Text } from '../../../ink.js'
import type { Tool } from '../../../Tool.js'
import { plural } from '../../../utils/stringUtils.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Select } from '../../CustomSelect/index.js'
import { Byline } from '../../design-system/Byline.js'
import { Dialog } from '../../design-system/Dialog.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import type { ServerInfo } from '../../mcp/types.js'
import {
  buildMcpToolListOptions,
  getServerToolsForView,
} from './mcpToolListModel.js'

type Props = {
  server: ServerInfo
  tools: Tool[]
  onSelectTool: (tool: Tool, index: number) => void
  onBack: () => void
}

export function MCPToolListView({
  server,
  tools,
  onSelectTool,
  onBack,
}: Props): React.ReactNode {
  const serverTools = React.useMemo(
    () => getServerToolsForView(server, tools),
    [server, tools],
  )

  const toolOptions = React.useMemo(
    () => buildMcpToolListOptions(server, serverTools),
    [server, serverTools],
  )

  return (
    <Dialog
      title={`Tools for ${server.name}`}
      subtitle={`${serverTools.length} ${plural(serverTools.length, 'tool')}`}
      onCancel={onBack}
      inputGuide={exitState =>
        exitState.pending ? (
          <Text>Press {exitState.keyName} again to exit</Text>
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
        )
      }
    >
      {serverTools.length === 0 ? (
        <Text dimColor>No tools available</Text>
      ) : (
        <Select
          options={toolOptions}
          onChange={value => {
            const index = parseInt(value)
            const tool = serverTools[index]
            if (tool) {
              onSelectTool(tool, index)
            }
          }}
          onCancel={onBack}
        />
      )}
    </Dialog>
  )
}
