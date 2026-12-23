import { getSessionId } from '../../../bootstrap/state.js'
import type { LocalJSXCommandContext } from '../../../commands.js'
import type { MCPServerConnection } from '../../../services/mcp/types.js'
import { getCwd } from '../../../utils/cwd.js'
import { getCurrentSessionTitle } from '../../../utils/sessionStorage.js'
import {
  buildAccountProperties,
  buildAPIProviderProperties,
  buildIDEProperties,
  buildMcpProperties,
  buildMemoryDiagnostics,
  buildSettingSourcesProperties,
  type Diagnostic,
  getModelDisplayLabel,
  type Property,
} from '../../../utils/status.js'
import type { ModelSetting } from '../../../utils/model/model.js'
import type { ThemeName } from '../../../utils/theme.js'

export function getStatusSessionFacts(): {
  sessionId: string
  customTitle: string | null
  cwd: string
} {
  const sessionId = getSessionId()
  return {
    sessionId,
    customTitle: getCurrentSessionTitle(sessionId) ?? null,
    cwd: getCwd(),
  }
}

export function buildStatusPrimaryProperties({
  sessionId,
  sessionNameValue,
  cwd,
}: {
  sessionId: string
  sessionNameValue: Property['value']
  cwd: string
}): Property[] {
  return [
    { label: 'Version', value: MACRO.VERSION },
    { label: 'Session name', value: sessionNameValue },
    { label: 'Session ID', value: sessionId },
    { label: 'cwd', value: cwd },
    ...buildAccountProperties(),
    ...buildAPIProviderProperties(),
  ]
}

export function buildStatusSecondaryProperties({
  mainLoopModel,
  mcpClients,
  theme,
  context,
}: {
  mainLoopModel: ModelSetting
  mcpClients: MCPServerConnection[]
  theme: ThemeName
  context: LocalJSXCommandContext
}): Property[] {
  const modelLabel = getModelDisplayLabel(mainLoopModel)

  return [
    { label: 'Model', value: modelLabel },
    ...buildIDEProperties(
      mcpClients,
      context.options.ideInstallationStatus,
      theme,
    ),
    ...buildMcpProperties(mcpClients, theme),
    ...buildSettingSourcesProperties(),
  ]
}

export async function buildStatusDiagnostics(): Promise<Diagnostic[]> {
  return [...(await buildMemoryDiagnostics())]
}
