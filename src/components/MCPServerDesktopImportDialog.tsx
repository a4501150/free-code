import React, { useCallback, useEffect, useState } from 'react'
import { Box, Text, useTheme } from '../ink.js'
import type {
  ConfigScope,
  McpServerConfig,
  ScopedMcpServerConfig,
} from '../services/mcp/types.js'
import { plural } from '../utils/stringUtils.js'
import { ConfigurableShortcutHint } from './ConfigurableShortcutHint.js'
import { SelectMulti } from './CustomSelect/SelectMulti.js'
import { Byline } from './design-system/Byline.js'
import { Dialog } from './design-system/Dialog.js'
import { KeyboardShortcutHint } from './design-system/KeyboardShortcutHint.js'
import {
  buildMcpImportOptions,
  findMcpServerCollisions,
  finishMcpImport,
  getDefaultMcpImportSelection,
  importMcpServers,
  loadExistingMcpServerConfigs,
} from './MCPServerDesktopImportDialogModel.js'

type Props = {
  servers: Record<string, McpServerConfig>
  scope: ConfigScope
  onDone(): void
}

export function MCPServerDesktopImportDialog({
  servers,
  scope,
  onDone,
}: Props): React.ReactNode {
  const serverNames = Object.keys(servers)
  const [existingServers, setExistingServers] = useState<
    Record<string, ScopedMcpServerConfig>
  >({})

  useEffect(() => {
    void loadExistingMcpServerConfigs().then(setExistingServers)
  }, [])

  const collisions = findMcpServerCollisions(serverNames, existingServers)

  async function onSubmit(selectedServers: string[]) {
    const importedCount = await importMcpServers({
      servers,
      selectedServers,
      scope,
      existingServers,
    })

    done(importedCount)
  }

  const [theme] = useTheme()

  const done = useCallback(
    (importedCount: number) => {
      finishMcpImport({ importedCount, scope, theme, onDone })
    },
    [theme, scope, onDone],
  )

  const handleEscCancel = useCallback(() => {
    done(0)
  }, [done])

  return (
    <>
      <Dialog
        title="Import MCP Servers from Claude Desktop"
        subtitle={`Found ${serverNames.length} MCP ${plural(serverNames.length, 'server')} in Claude Desktop.`}
        color="success"
        onCancel={handleEscCancel}
        hideInputGuide
      >
        {collisions.length > 0 && (
          <Text color="warning">
            Note: Some servers already exist with the same name. If selected,
            they will be imported with a numbered suffix.
          </Text>
        )}
        <Text>Please select the servers you want to import:</Text>

        <SelectMulti
          options={buildMcpImportOptions(serverNames, collisions)}
          defaultValue={getDefaultMcpImportSelection(serverNames, collisions)}
          onSubmit={onSubmit}
          onCancel={handleEscCancel}
          hideIndexes
        />
      </Dialog>
      <Box paddingX={1}>
        <Text dimColor italic>
          <Byline>
            <KeyboardShortcutHint shortcut="Space" action="select" />
            <KeyboardShortcutHint shortcut="Enter" action="confirm" />
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Confirmation"
              description="cancel"
            />
          </Byline>
        </Text>
      </Box>
    </>
  )
}
