import type { Command } from '../../commands.js'
import * as tagImpl from './tag.js'

const tag = {
  type: 'local-jsx',
  name: 'tag',
  description: 'Toggle a searchable tag on the current session',
  isEnabled: () => true,
  argumentHint: '<tag-name>',
  call: (...args) => Reflect.apply(tagImpl.call, undefined, args),
} satisfies Command

export default tag
