import { mcpInfoFromString } from 'src/services/mcp/mcpStringUtils.js'
import { isMcpTool } from 'src/services/mcp/utils.js'
import type { Tool, Tools } from 'src/Tool.js'
import { filterToolsForAgent } from 'src/tools/AgentTool/agentToolUtils.js'
import { AGENT_TOOL_NAME } from 'src/tools/AgentTool/constants.js'
import { BashTool } from 'src/tools/BashTool/BashTool.js'
import { ExitPlanModeTool } from 'src/tools/ExitPlanModeTool/ExitPlanModeTool.js'
import { FileEditTool } from 'src/tools/FileEditTool/FileEditTool.js'
import { FileReadTool } from 'src/tools/FileReadTool/FileReadTool.js'
import { FileWriteTool } from 'src/tools/FileWriteTool/FileWriteTool.js'
import { ListMcpResourcesTool } from 'src/tools/ListMcpResourcesTool/ListMcpResourcesTool.js'
import { ReadMcpResourceTool } from 'src/tools/ReadMcpResourceTool/ReadMcpResourceTool.js'
import { TaskCreateTool } from 'src/tools/TaskCreateTool/TaskCreateTool.js'
import { TaskGetTool } from 'src/tools/TaskGetTool/TaskGetTool.js'
import { TaskListTool } from 'src/tools/TaskListTool/TaskListTool.js'
import { BackgroundTaskStopTool } from 'src/tools/BackgroundTaskStopTool/BackgroundTaskStopTool.js'
import { TaskUpdateTool } from 'src/tools/TaskUpdateTool/TaskUpdateTool.js'
import { count } from '../../utils/array.js'

type ToolBucket = {
  name: string
  toolNames: Set<string>
  isMcp?: boolean
}

type ToolBuckets = {
  READ_ONLY: ToolBucket
  EDIT: ToolBucket
  EXECUTION: ToolBucket
  MCP: ToolBucket
  OTHER: ToolBucket
}

function getToolBuckets(): ToolBuckets {
  return {
    READ_ONLY: {
      name: 'Read-only tools',
      toolNames: new Set([
        ExitPlanModeTool.name,
        FileReadTool.name,
        TaskCreateTool.name,
        TaskGetTool.name,
        TaskListTool.name,
        TaskUpdateTool.name,
        BackgroundTaskStopTool.name,
        ListMcpResourcesTool.name,
        ReadMcpResourceTool.name,
      ]),
    },
    EDIT: {
      name: 'Edit tools',
      toolNames: new Set([FileEditTool.name, FileWriteTool.name]),
    },
    EXECUTION: {
      name: 'Execution tools',
      toolNames: new Set([BashTool.name]),
    },
    MCP: {
      name: 'MCP tools',
      toolNames: new Set(),
      isMcp: true,
    },
    OTHER: {
      name: 'Other tools',
      toolNames: new Set(),
    },
  }
}

export type SelectorToolBucketId =
  | 'bucket-readonly'
  | 'bucket-edit'
  | 'bucket-execution'
  | 'bucket-mcp'
  | 'bucket-other'

export type SelectorToolBucket = {
  id: SelectorToolBucketId
  name: string
  tools: Tool[]
}

export function getCustomAgentTools(tools: Tools): readonly Tool[] {
  return filterToolsForAgent({ tools, isBuiltIn: false, isAsync: false })
}

// Expand wildcard or undefined to explicit tool list for internal state
export function expandInitialToolSelection(
  initialTools: string[] | undefined,
  customAgentTools: readonly Tool[],
): string[] {
  return !initialTools || initialTools.includes('*')
    ? customAgentTools.map(t => t.name)
    : initialTools
}

export function getValidSelectedTools(
  selectedTools: string[],
  customAgentTools: readonly Tool[],
): string[] {
  const toolNames = new Set(customAgentTools.map(t => t.name))
  return selectedTools.filter(name => toolNames.has(name))
}

export function areAllToolsSelected(
  validSelectedTools: string[],
  customAgentTools: readonly Tool[],
): boolean {
  return (
    validSelectedTools.length === customAgentTools.length &&
    customAgentTools.length > 0
  )
}

export function getConfirmedToolSelection(
  validSelectedTools: string[],
  customAgentTools: readonly Tool[],
): string[] | undefined {
  const allToolNames = customAgentTools.map(t => t.name)
  const areAllSelected =
    validSelectedTools.length === allToolNames.length &&
    allToolNames.every(name => validSelectedTools.includes(name))
  return areAllSelected ? undefined : validSelectedTools
}

export function toggleToolSelection(
  current: string[],
  toolName: string,
): string[] {
  if (!toolName) return current
  return current.includes(toolName)
    ? current.filter(t => t !== toolName)
    : [...current, toolName]
}

export function toggleToolsSelection(
  current: string[],
  toolNames: string[],
  select: boolean,
): string[] {
  if (select) {
    const toolsToAdd = toolNames.filter(t => !current.includes(t))
    return [...current, ...toolsToAdd]
  }
  return current.filter(t => !toolNames.includes(t))
}

export function isToolGroupFullySelected(
  tools: Tool[],
  selectedSet: Set<string>,
): boolean {
  return count(tools, t => selectedSet.has(t.name)) === tools.length
}

export function getSelectorToolBuckets(
  tools: readonly Tool[],
): SelectorToolBucket[] {
  const toolBuckets = getToolBuckets()
  const buckets = {
    readOnly: [] as Tool[],
    edit: [] as Tool[],
    execution: [] as Tool[],
    mcp: [] as Tool[],
    other: [] as Tool[],
  }

  tools.forEach(tool => {
    if (isMcpTool(tool)) {
      buckets.mcp.push(tool)
    } else if (toolBuckets.READ_ONLY.toolNames.has(tool.name)) {
      buckets.readOnly.push(tool)
    } else if (toolBuckets.EDIT.toolNames.has(tool.name)) {
      buckets.edit.push(tool)
    } else if (toolBuckets.EXECUTION.toolNames.has(tool.name)) {
      buckets.execution.push(tool)
    } else if (tool.name !== AGENT_TOOL_NAME) {
      buckets.other.push(tool)
    }
  })

  const configs: SelectorToolBucket[] = [
    {
      id: 'bucket-readonly',
      name: toolBuckets.READ_ONLY.name,
      tools: buckets.readOnly,
    },
    {
      id: 'bucket-edit',
      name: toolBuckets.EDIT.name,
      tools: buckets.edit,
    },
    {
      id: 'bucket-execution',
      name: toolBuckets.EXECUTION.name,
      tools: buckets.execution,
    },
    {
      id: 'bucket-mcp',
      name: toolBuckets.MCP.name,
      tools: buckets.mcp,
    },
    {
      id: 'bucket-other',
      name: toolBuckets.OTHER.name,
      tools: buckets.other,
    },
  ]

  return configs.filter(config => config.tools.length > 0)
}

export function getMcpServerBuckets(tools: readonly Tool[]): Array<{
  serverName: string
  tools: Tool[]
}> {
  const serverMap = new Map<string, Tool[]>()

  tools.forEach(tool => {
    if (isMcpTool(tool)) {
      const mcpInfo = mcpInfoFromString(tool.name)
      if (mcpInfo?.serverName) {
        const existing = serverMap.get(mcpInfo.serverName) || []
        existing.push(tool)
        serverMap.set(mcpInfo.serverName, existing)
      }
    }
  })

  return Array.from(serverMap.entries())
    .map(([serverName, tools]) => ({ serverName, tools }))
    .sort((a, b) => a.serverName.localeCompare(b.serverName))
}

export function getToolSelectionDisplayName(tool: Tool): string {
  if (tool.name.startsWith('mcp__')) {
    const mcpInfo = mcpInfoFromString(tool.name)
    return mcpInfo ? `${mcpInfo.toolName} (${mcpInfo.serverName})` : tool.name
  }
  return tool.name
}
