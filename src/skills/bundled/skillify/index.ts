import type { Message } from '../../../types/message.js'
import { globalConfigDir } from '../../../utils/envUtils.js'
import {
  getMessagesAfterCompactBoundary,
  getUserMessageText,
} from '../../../utils/messages.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

function extractUserMessages(messages: Message[]): string[] {
  return messages
    .map(getUserMessageText)
    .filter((text): text is string => text !== null && text.trim().length > 0)
}

export function registerSkillifySkill(): void {
  registerBundledSkillDir({
    name: 'skillify',
    skillMd,
    appendArguments: false,
    prepare(args, context) {
      const userMessages = extractUserMessages(
        getMessagesAfterCompactBoundary(context.messages),
      )
      return {
        userMessages: userMessages.join('\n\n---\n\n'),
        userDescriptionBlock: args
          ? `The user described this process as: "${args}"`
          : '',
        globalConfigDir: globalConfigDir(),
      }
    },
  })
}
