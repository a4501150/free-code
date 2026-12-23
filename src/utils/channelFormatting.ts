import type { ChannelEntry } from '../bootstrap/state.js'

export function formatChannelEntry(entry: ChannelEntry): string {
  return entry.kind === 'plugin'
    ? `plugin:${entry.name}@${entry.marketplace}`
    : `server:${entry.name}`
}

export function formatChannelList(channels: readonly ChannelEntry[]): string {
  return channels.map(formatChannelEntry).join(', ')
}
