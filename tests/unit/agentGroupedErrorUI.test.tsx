import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { getDefaultAppState } from '../../src/state/AppStateStore.js'
import { AppStateProvider } from '../../src/state/AppState.js'
import { renderGroupedAgentToolUse } from '../../src/tools/AgentTool/UI.js'
import { renderToString } from '../../src/utils/staticRender.js'
import { setupTestConfig } from '../helpers/testConfig.js'

describe('grouped agent error UI', () => {
  test('expanded row shows the tool error instead of an empty body', async () => {
    const config = setupTestConfig({
      model: 'openai:gpt-test',
      providers: {
        openai: {
          type: 'openai-chat-completions',
          models: [{ id: 'gpt-test' }],
        },
      },
    })
    const toolUseId = 'toolu_failed_agent'
    const errorText =
      "Error: Agent type 'Explore' not found. Available agents: general-purpose, fork, advisor"
    const node = renderGroupedAgentToolUse(
      [
        {
          param: {
            type: 'tool_use',
            id: toolUseId,
            name: 'Agent',
            input: {
              subagent_type: 'Explore',
              description: 'Review change for code reuse',
              prompt: 'Review the diff.',
            },
          } as never,
          isResolved: true,
          isError: true,
          isInProgress: false,
          progressMessages: [],
          result: {
            param: {
              type: 'tool_result',
              tool_use_id: toolUseId,
              is_error: true,
              content: errorText,
            } as never,
            output: `Error: ${errorText}`,
          },
        },
      ],
      { shouldAnimate: false, tools: [] as never },
    )
    try {
      const output = await renderToString(
        <AppStateProvider
          initialState={{
            ...getDefaultAppState(),
            expandedAgentToolUseIds: new Set([toolUseId]),
          }}
        >
          {node}
        </AppStateProvider>,
        100,
      )

      expect(output).toContain('Failed (0 tool uses)')
      expect(output).not.toContain('Done (0 tool uses)')
      expect(output).toContain("Agent type 'Explore' not found")
    } finally {
      config.restore()
    }
  })
})
