import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { GENERAL_PURPOSE_AGENT } from '../../src/tools/AgentTool/built-in/generalPurposeAgent.js'
import { getPrompt } from '../../src/tools/AgentTool/prompt.js'

describe('Agent tool omitted subagent_type', () => {
  test('call site defaults omitted subagent_type to general-purpose', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/tools/AgentTool/AgentTool.tsx'),
      'utf8',
    )
    expect(source).toContain('subagent_type ?? GENERAL_PURPOSE_AGENT.agentType')
    // If general-purpose is filtered out (deny rule, allowedAgentTypes),
    // the lookup fails with the available-agents error.
    expect(source).toContain('not found. Available agents:')
  })
})

describe('Agent tool prompt subagent_type sentence', () => {
  // The prompt is mode-agnostic: coordinator mode runs the same registry and
  // the same Agent-tool description as normal mode.
  test('prompt always advertises general-purpose as the omitted default', async () => {
    const prompt = await getPrompt([GENERAL_PURPOSE_AGENT])
    expect(prompt).toContain('when omitted, the general-purpose agent is used')
    expect(prompt).toContain('subagent_type')
  })
})
