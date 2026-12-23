import * as path from 'path'
import { clearServerCache } from '../../../services/mcp/client.js'
import type {
  MCPServerConnection,
  ScopedMcpServerConfig,
} from '../../../services/mcp/types.js'
import { getCwd } from '../../../utils/cwd.js'
import type { DetectedIDEInfo } from '../../../utils/ide.js'

/**
 * Formats workspace folders for display, stripping cwd and showing tail end of paths.
 */
export function formatWorkspaceFolders(
  folders: string[],
  maxLength: number = 100,
): string {
  if (folders.length === 0) return ''

  const cwd = getCwd()

  const foldersToShow = folders.slice(0, 2)
  const hasMore = folders.length > 2

  const ellipsisOverhead = hasMore ? 3 : 0

  // Account for commas and spaces between paths (", " = 2 chars per separator)
  const separatorOverhead = (foldersToShow.length - 1) * 2
  const availableLength = maxLength - separatorOverhead - ellipsisOverhead

  const maxLengthPerPath = Math.floor(availableLength / foldersToShow.length)

  const cwdNFC = cwd.normalize('NFC')
  const formattedFolders = foldersToShow.map(folder => {
    // Normalize both to NFC for consistent comparison (macOS uses NFD paths)
    const folderNFC = folder.normalize('NFC')
    if (folderNFC.startsWith(cwdNFC + path.sep)) {
      folder = folderNFC.slice(cwdNFC.length + 1)
    }

    if (folder.length <= maxLengthPerPath) {
      return folder
    }
    return '…' + folder.slice(-(maxLengthPerPath - 1))
  })

  let result = formattedFolders.join(', ')
  if (hasMore) {
    result += ', …'
  }

  return result
}

export function buildIdeSelectOptions(
  availableIDEs: DetectedIDEInfo[],
): Array<{ label: string; value: string; description: string | undefined }> {
  const ideCounts = availableIDEs.reduce<Record<string, number>>((acc, ide) => {
    acc[ide.name] = (acc[ide.name] || 0) + 1
    return acc
  }, {})

  return availableIDEs
    .map(ide => {
      const hasMultipleInstances = (ideCounts[ide.name] || 0) > 1
      const showWorkspace =
        hasMultipleInstances && ide.workspaceFolders.length > 0

      return {
        label: ide.name,
        value: ide.port.toString(),
        description: showWorkspace
          ? formatWorkspaceFolders(ide.workspaceFolders)
          : undefined,
      }
    })
    .concat([{ label: 'None', value: 'None', description: undefined }])
}

export function buildIdeConnectionConfig({
  dynamicMcpConfig,
  currentIDE,
  selectedIDE,
}: {
  dynamicMcpConfig?: Record<string, ScopedMcpServerConfig>
  currentIDE: DetectedIDEInfo | null
  selectedIDE?: DetectedIDEInfo
}): {
  newConfig: Record<string, ScopedMcpServerConfig>
  connecting: boolean
} {
  const newConfig = { ...(dynamicMcpConfig || {}) }
  if (currentIDE) {
    delete newConfig.ide
  }
  if (!selectedIDE) {
    return { newConfig, connecting: false }
  }
  const url = selectedIDE.url
  newConfig.ide = {
    type: url.startsWith('ws:') ? 'ws-ide' : 'sse-ide',
    url: url,
    ideName: selectedIDE.name,
    authToken: selectedIDE.authToken,
    ideRunningInWindows: selectedIDE.ideRunningInWindows,
    scope: 'dynamic' as const,
  } as ScopedMcpServerConfig
  return { newConfig, connecting: true }
}

export function disconnectIdeClient(ideClient: MCPServerConnection): void {
  if (ideClient.type !== 'connected') return
  // Null out onclose to prevent auto-reconnection
  ideClient.client.onclose = () => {}
  void clearServerCache('ide', ideClient.config)
}
