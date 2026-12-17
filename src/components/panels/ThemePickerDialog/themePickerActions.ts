import { gracefulShutdown } from '../../../utils/gracefulShutdown.js'

export async function exitThemePicker(): Promise<void> {
  await gracefulShutdown(0)
}
