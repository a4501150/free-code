import {
  type ChannelEntry,
  getAllowedChannels,
  getHasDevChannels,
} from '../../bootstrap/state.js'
import { getChannelAllowlist } from '../../services/mcp/channelAllowlist.js'
import { getMcpConfigsByScope } from '../../services/mcp/config.js'
import { formatChannelEntry } from '../../utils/channelFormatting.js'
import { loadInstalledPluginsV2 } from '../../utils/plugins/installedPluginsManager.js'

export type UnmatchedChannel = {
  entry: ChannelEntry
  why: string
}

export type ChannelsNoticeModel = {
  channels: ChannelEntry[]
  list: string
  unmatched: UnmatchedChannel[]
  flag: string
}

export function buildChannelsNoticeModel(): ChannelsNoticeModel {
  const channels = getAllowedChannels()
  if (channels.length === 0) {
    return { channels, list: '', unmatched: [], flag: '--channels' }
  }

  // When both flags are passed, the list mixes entries and a single flag
  // name would be wrong for half of it. entry.dev distinguishes origin.
  const hasNonDev = channels.some(c => !c.dev)
  const flag =
    getHasDevChannels() && hasNonDev
      ? 'Channels'
      : getHasDevChannels()
        ? '--dangerously-load-development-channels'
        : '--channels'

  return {
    channels,
    list: channels.map(formatChannelEntry).join(', '),
    unmatched: findUnmatchedChannels(channels),
    flag,
  }
}

export function findUnmatchedChannels(
  entries: readonly ChannelEntry[],
): UnmatchedChannel[] {
  // Server-kind: build one Set from all scopes up front. getMcpConfigsByScope
  // is not cached (project scope walks the dir tree); getMcpConfigByName would
  // redo that walk per entry.
  const scopes = ['user', 'project', 'local'] as const
  const configured = new Set<string>()
  for (const scope of scopes) {
    for (const name of Object.keys(getMcpConfigsByScope(scope).servers)) {
      configured.add(name)
    }
  }

  // Plugin-kind installed check: installed_plugins.json keys are
  // `name@marketplace`. loadInstalledPluginsV2 is cached.
  const installedPluginIds = new Set(
    Object.keys(loadInstalledPluginsV2().plugins),
  )

  // Plugin-kind allowlist check: same {marketplace, plugin} test as the
  // gate at channelNotification.ts. entry.dev bypasses (dev flag opts out
  // of the allowlist). Cold cache yields [] so every plugin entry warns;
  // same tradeoff the gate already accepts.
  const allowed = getChannelAllowlist()

  // Independent ifs — a plugin entry that's both uninstalled AND
  // unlisted shows two lines. Server kind checks config + dev flag.
  const out: UnmatchedChannel[] = []
  for (const entry of entries) {
    if (entry.kind === 'server') {
      if (!configured.has(entry.name)) {
        out.push({ entry, why: 'no MCP server configured with that name' })
      }
      if (!entry.dev) {
        out.push({
          entry,
          why: 'server: entries need --dangerously-load-development-channels',
        })
      }
      continue
    }
    if (!installedPluginIds.has(`${entry.name}@${entry.marketplace}`)) {
      out.push({ entry, why: 'plugin not installed' })
    }
    if (
      !entry.dev &&
      !allowed.some(
        e => e.plugin === entry.name && e.marketplace === entry.marketplace,
      )
    ) {
      out.push({ entry, why: 'not on the approved channels allowlist' })
    }
  }
  return out
}
