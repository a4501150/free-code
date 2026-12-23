import type { Command } from '../../commands.js'
import * as themeImpl from './theme.js'

const theme = {
  type: 'local-jsx',
  name: 'theme',
  description: 'Change the theme',
  call: (...args) => Reflect.apply(themeImpl.call, undefined, args),
} satisfies Command

export default theme
