/**
 * Shared helper functions and types for plugin details views
 *
 * Used by both DiscoverPlugins and BrowseMarketplace components.
 */

import * as React from 'react'
import { ConfigurableShortcutHint } from '../../components/ConfigurableShortcutHint.js'
import { Byline } from '../../components/design-system/Byline.js'
import { Box, Text } from '../../ink.js'
import {
  buildPluginDetailsMenuOptions,
  extractGitHubRepo,
  type InstallablePlugin,
  isLocalPluginSource,
  loadLocalPluginComponentSummary,
  type PluginDetailsMenuOption,
} from './pluginMarketplaceModel.js'

export {
  buildPluginDetailsMenuOptions,
  extractGitHubRepo,
  type InstallablePlugin,
  type PluginDetailsMenuOption,
}

export function PluginSelectionKeyHint({
  hasSelection,
}: {
  hasSelection: boolean
}): React.ReactNode {
  return (
    <Box marginTop={1}>
      <Text dimColor italic>
        <Byline>
          {hasSelection && (
            <ConfigurableShortcutHint
              action="plugin:install"
              context="Plugin"
              description="install"
              bold
            />
          )}
          <ConfigurableShortcutHint
            action="plugin:toggle"
            context="Plugin"
            description="toggle"
          />
          <ConfigurableShortcutHint
            action="select:accept"
            context="Select"
            description="details"
          />
          <ConfigurableShortcutHint
            action="confirm:no"
            context="Confirmation"
            description="back"
          />
        </Byline>
      </Text>
    </Box>
  )
}

/**
 * Component summary for plugins with a local ('./') marketplace source:
 * scans the plugin directory on disk (commands/, agents/, skills/, hooks/,
 * .mcp.json) instead of showing the "discovered at installation" placeholder.
 * Remote sources can't be summarized without downloading them.
 */
export function LocalPluginComponents({
  plugin,
}: {
  plugin: InstallablePlugin
}): React.ReactNode {
  const source = plugin.entry.source
  const isLocalPath = isLocalPluginSource(source)
  const [summary, setSummary] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!isLocalPath) {
      return
    }
    let cancelled = false
    void loadLocalPluginComponentSummary(plugin).then(result => {
      if (!cancelled && result !== null) {
        setSummary(result)
      }
    })
    return () => {
      cancelled = true
    }
  }, [plugin, isLocalPath])

  if (!isLocalPath) {
    return null
  }
  return (
    <Text dimColor>
      · {summary ?? 'Components will be discovered at installation'}
    </Text>
  )
}
