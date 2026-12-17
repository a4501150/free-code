import sample from 'lodash-es/sample.js'
import { gracefulShutdown } from './gracefulShutdown.js'

const GOODBYE_MESSAGES = ['Goodbye!', 'See ya!', 'Bye!', 'Catch you later!']

export function getRandomGoodbyeMessage(): string {
  return sample(GOODBYE_MESSAGES) ?? 'Goodbye!'
}

export async function shutdownForPromptExit(): Promise<void> {
  await gracefulShutdown(0, 'prompt_input_exit')
}
