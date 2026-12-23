import { gracefulShutdownSync } from '../utils/gracefulShutdown.js'

export {
  formatChannelEntry,
  formatChannelList,
} from '../utils/channelFormatting.js'

export function exitDevChannelsDialog(): void {
  gracefulShutdownSync(1)
}

export function dismissDevChannelsDialog(): void {
  gracefulShutdownSync(0)
}
