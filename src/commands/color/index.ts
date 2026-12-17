import type { Command } from '../../commands.js'
import * as colorImpl from './color.js'

const color = {
  type: 'local-jsx',
  name: 'color',
  description: 'Set the prompt bar color for this session',
  immediate: true,
  argumentHint: '<color|default>',
  call: (...args) => Reflect.apply(colorImpl.call, undefined, args),
} satisfies Command

export default color
