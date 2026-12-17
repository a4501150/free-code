import type { AgentDefinitionsResult } from '../tools/AgentTool/loadAgentsDir.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import {
  getActiveNotices,
  type StatusNoticeContext,
} from '../utils/statusNoticeDefinitions.js'

export async function loadStatusNoticeContext(
  agentDefinitions?: AgentDefinitionsResult,
): Promise<StatusNoticeContext> {
  const memoryFiles = await getMemoryFiles()
  return { agentDefinitions, memoryFiles }
}

export function selectActiveNotices(context: StatusNoticeContext) {
  return getActiveNotices(context)
}
