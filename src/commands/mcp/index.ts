import type { Command } from '../../commands.js'
import * as mcpImpl from './mcp.js'

const mcp = {
  type: 'local-jsx',
  name: 'mcp',
  description: 'Manage MCP servers',
  immediate: true,
  argumentHint: '[enable|disable [server-name]]',
  call: (...args) => Reflect.apply(mcpImpl.call, undefined, args),
} satisfies Command

export default mcp
