import type { Command } from '../../commands.js'
import * as exportImpl from './export.js'

const exportCommand = {
  type: 'local-jsx',
  name: 'export',
  description: 'Export the current conversation to a file or clipboard',
  argumentHint: '[filename]',
  call: (...args) => Reflect.apply(exportImpl.call, undefined, args),
} satisfies Command

export default exportCommand
