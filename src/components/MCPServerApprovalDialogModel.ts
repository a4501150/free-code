import partition from 'lodash-es/partition.js'
import {
  getSettings_DEPRECATED,
  updateSettingsForSource,
} from '../utils/settings/settings.js'

export type McpServerApprovalDecision = 'yes' | 'yes_all' | 'no'

export function recordMcpServerApproval(
  serverName: string,
  decision: McpServerApprovalDecision,
): void {
  switch (decision) {
    case 'yes':
    case 'yes_all': {
      const currentSettings = getSettings_DEPRECATED() || {}
      const enabledServers = currentSettings.enabledMcpjsonServers || []

      if (!enabledServers.includes(serverName)) {
        updateSettingsForSource('localSettings', {
          enabledMcpjsonServers: [...enabledServers, serverName],
        })
      }

      if (decision === 'yes_all') {
        updateSettingsForSource('localSettings', {
          enableAllProjectMcpServers: true,
        })
      }
      break
    }
    case 'no': {
      const currentSettings = getSettings_DEPRECATED() || {}
      const disabledServers = currentSettings.disabledMcpjsonServers || []

      if (!disabledServers.includes(serverName)) {
        updateSettingsForSource('localSettings', {
          disabledMcpjsonServers: [...disabledServers, serverName],
        })
      }
      break
    }
  }
}

export function recordMcpServerSelection(
  serverNames: readonly string[],
  selectedServers: readonly string[],
): void {
  const currentSettings = getSettings_DEPRECATED() || {}
  const enabledServers = currentSettings.enabledMcpjsonServers || []
  const disabledServers = currentSettings.disabledMcpjsonServers || []

  const [approvedServers, rejectedServers] = partition(
    [...serverNames],
    server => selectedServers.includes(server),
  )

  if (approvedServers.length > 0) {
    const newEnabledServers = [
      ...new Set([...enabledServers, ...approvedServers]),
    ]
    updateSettingsForSource('localSettings', {
      enabledMcpjsonServers: newEnabledServers,
    })
  }

  if (rejectedServers.length > 0) {
    const newDisabledServers = [
      ...new Set([...disabledServers, ...rejectedServers]),
    ]
    updateSettingsForSource('localSettings', {
      disabledMcpjsonServers: newDisabledServers,
    })
  }
}

export function rejectAllMcpServers(serverNames: readonly string[]): void {
  const currentSettings = getSettings_DEPRECATED() || {}
  const disabledServers = currentSettings.disabledMcpjsonServers || []

  const newDisabledServers = [...new Set([...disabledServers, ...serverNames])]

  updateSettingsForSource('localSettings', {
    disabledMcpjsonServers: newDisabledServers,
  })
}
