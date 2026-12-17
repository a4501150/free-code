import React, { useMemo } from 'react'
import { Box, Link, Text } from '../../ink.js'
import {
  buildMcpDiagnosticsModel,
  type DuplicateServerDiagnostics,
  type McpScopeDiagnostics,
} from './mcpDiagnosticsModel.js'

function McpConfigErrorSection({
  section,
}: {
  section: McpScopeDiagnostics
}): React.ReactNode {
  const { parsingErrors, warnings } = section
  const hasErrors = parsingErrors.length > 0
  const hasWarnings = warnings.length > 0

  if (!hasErrors && !hasWarnings) {
    return null
  }

  return (
    <Box flexDirection="column" marginTop={1}>
      <Box>
        {(hasErrors || hasWarnings) && (
          <Text color={hasErrors ? 'error' : 'warning'}>
            [{hasErrors ? 'Failed to parse' : 'Contains warnings'}]{' '}
          </Text>
        )}
        <Text>{section.scopeLabel}</Text>
      </Box>
      <Box>
        <Text dimColor>Location: </Text>
        <Text dimColor>{section.location}</Text>
      </Box>
      <Box marginLeft={1} flexDirection="column">
        {parsingErrors.map((error, i) => (
          <Box key={`error-${i}`}>
            <Text>
              <Text dimColor>└ </Text>
              <Text color="error">[Error]</Text>
              <Text dimColor>
                {' '}
                {error.serverName && `[${error.serverName}] `}
                {error.path && error.path !== '' ? `${error.path}: ` : ''}
                {error.message}
              </Text>
            </Text>
          </Box>
        ))}
        {warnings.map((warning, i) => (
          <Box key={`warning-${i}`}>
            <Text>
              <Text dimColor>└ </Text>
              <Text color="warning">[Warning]</Text>
              <Text dimColor>
                {' '}
                {warning.serverName && `[${warning.serverName}] `}
                {warning.path && warning.path !== '' ? `${warning.path}: ` : ''}
                {warning.message}
              </Text>
            </Text>
          </Box>
        ))}
      </Box>
    </Box>
  )
}

/**
 * Servers defined in more than one scope are shadowed by the higher-priority
 * definition — surface the name, every defining file, and the approval /
 * disabled state that applies to it, so "why is my server not the one I
 * edited" is answerable from this screen alone.
 */
function DuplicateServerNamesSection({
  duplicates,
}: {
  duplicates: DuplicateServerDiagnostics[]
}): React.ReactNode {
  if (duplicates.length === 0) {
    return null
  }

  return (
    <Box flexDirection="column" marginTop={1}>
      <Box>
        <Text color="warning">[Duplicate server names] </Text>
        <Text>
          Servers defined in multiple scopes are shadowed by the higher-priority
          definition
        </Text>
      </Box>
      {duplicates.map(duplicate => (
        <Box key={duplicate.name} flexDirection="column" marginLeft={1}>
          <Box flexDirection="column">
            <Text>
              <Text dimColor>└ </Text>
              <Text>{duplicate.name}</Text>
              {duplicate.disabled ? (
                <Text color="warning"> [disabled]</Text>
              ) : null}
            </Text>
            {duplicate.definers.map(definer => (
              <Box key={definer.scope} marginLeft={2}>
                <Text dimColor>
                  {definer.label}: {definer.location}
                  {definer.approval !== null
                    ? ` · approval: ${definer.approval}`
                    : ''}
                </Text>
              </Box>
            ))}
          </Box>
        </Box>
      ))}
    </Box>
  )
}

export function McpParsingWarnings(): React.ReactNode {
  const model = useMemo(buildMcpDiagnosticsModel, [])

  if (!model.hasParsingErrors && !model.hasWarnings && !model.hasDuplicates) {
    return null
  }

  return (
    <Box flexDirection="column" marginTop={1} marginBottom={1}>
      <Text bold>MCP Config Diagnostics</Text>
      <Box marginTop={1}>
        <Text dimColor>
          For help configuring MCP servers, see:{' '}
          <Link url="https://code.claude.com/docs/en/mcp">
            https://code.claude.com/docs/en/mcp
          </Link>
        </Text>
      </Box>
      {model.sections.map(section => (
        <McpConfigErrorSection key={section.scope} section={section} />
      ))}
      <DuplicateServerNamesSection duplicates={model.duplicates} />
    </Box>
  )
}
