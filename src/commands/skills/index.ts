import type { Command } from '../../commands.js'
import * as skillsImpl from './skills.js'

const skills = {
  type: 'local-jsx',
  name: 'skills',
  description: 'List available skills',
  call: (...args) => Reflect.apply(skillsImpl.call, undefined, args),
} satisfies Command

export default skills
