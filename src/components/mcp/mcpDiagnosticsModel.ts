import {
  getMcpConfigsByScope,
  isMcpServerDisabled,
} from 'src/services/mcp/config.js'
import type { ConfigScope } from 'src/services/mcp/types.js'
import {
  describeMcpConfigFilePath,
  getProjectMcpServerStatus,
  getScopeLabel,
} from 'src/services/mcp/utils.js'
import type { ValidationError } from 'src/utils/settings/validation.js'

export type McpDiagnosticItem = {
  serverName?: string
  path?: string
  message: string
}

export type McpScopeDiagnostics = {
  scope: ConfigScope
  scopeLabel: string
  location: string
  parsingErrors: McpDiagnosticItem[]
  warnings: McpDiagnosticItem[]
}

export type DuplicateServerDefiner = {
  scope: ConfigScope
  label: string
  location: string
  approval: string | null
}

export type DuplicateServerDiagnostics = {
  name: string
  disabled: boolean
  definers: DuplicateServerDefiner[]
}

export type McpDiagnosticsModel = {
  hasParsingErrors: boolean
  hasWarnings: boolean
  hasDuplicates: boolean
  sections: McpScopeDiagnostics[]
  duplicates: DuplicateServerDiagnostics[]
}

function filterErrors(
  errors: ValidationError[],
  severity: 'fatal' | 'warning',
): ValidationError[] {
  return errors.filter(e => e.mcpErrorMetadata?.severity === severity)
}

function toDiagnosticItem(error: ValidationError): McpDiagnosticItem {
  return {
    serverName: error.mcpErrorMetadata?.serverName,
    path: error.path,
    message: error.message,
  }
}

export function buildMcpDiagnosticsModel(): McpDiagnosticsModel {
  // Config files don't change during dialog lifetime; read once.
  const scopes = [
    { scope: 'user', config: getMcpConfigsByScope('user') },
    { scope: 'project', config: getMcpConfigsByScope('project') },
    { scope: 'local', config: getMcpConfigsByScope('local') },
  ] satisfies Array<{
    scope: ConfigScope
    config: { errors: ValidationError[]; servers: object }
  }>

  const sections: McpScopeDiagnostics[] = scopes.map(({ scope, config }) => ({
    scope,
    scopeLabel: getScopeLabel(scope),
    location: describeMcpConfigFilePath(scope),
    parsingErrors: filterErrors(config.errors, 'fatal').map(toDiagnosticItem),
    warnings: filterErrors(config.errors, 'warning').map(toDiagnosticItem),
  }))

  const scopesByName = new Map<string, ConfigScope[]>()
  for (const { scope, config } of scopes) {
    for (const name of Object.keys(config.servers)) {
      scopesByName.set(name, [...(scopesByName.get(name) ?? []), scope])
    }
  }

  const duplicates: DuplicateServerDiagnostics[] = [...scopesByName.entries()]
    .filter(([, definers]) => definers.length > 1)
    .map(([name, definers]) => ({
      name,
      disabled: isMcpServerDisabled(name),
      definers: definers.map(scope => ({
        scope,
        label: getScopeLabel(scope),
        location: describeMcpConfigFilePath(scope),
        approval:
          scope !== 'user' ? String(getProjectMcpServerStatus(name)) : null,
      })),
    }))

  return {
    hasParsingErrors: sections.some(s => s.parsingErrors.length > 0),
    hasWarnings: sections.some(s => s.warnings.length > 0),
    hasDuplicates: duplicates.length > 0,
    sections,
    duplicates,
  }
}
