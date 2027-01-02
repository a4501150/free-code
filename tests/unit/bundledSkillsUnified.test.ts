import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import {
  ensureBundledSkill,
  promptText,
} from '../helpers/bundledSkillTestUtils.js'
import { registerBatchSkill } from '../../src/skills/bundled/batch/index.js'
import { registerCleanAgentDocsSkill } from '../../src/skills/bundled/clean-agent-docs/index.js'
import { registerDebugSkill } from '../../src/skills/bundled/debug/index.js'
import { registerDreamSkill } from '../../src/skills/bundled/dream/index.js'
import { initBundledSkills } from '../../src/skills/bundled/index.js'
import { registerInitSkill } from '../../src/skills/bundled/init/index.js'
import { registerKeybindingsSkill } from '../../src/skills/bundled/keybindings-help/index.js'
import { registerLoopSkill } from '../../src/skills/bundled/loop/index.js'
import { registerSimplifySkill } from '../../src/skills/bundled/simplify/index.js'
import { registerSkillifySkill } from '../../src/skills/bundled/skillify/index.js'
import { getBundledSkills } from '../../src/skills/bundledSkills.js'

const repoRoot = join(import.meta.dir, '..', '..')

describe('bundled skill directories', () => {
  test('every bundled skill dir has a SKILL.md with matching frontmatter name', () => {
    const bundledDir = join(repoRoot, 'src/skills/bundled')
    const dirs = readdirSync(bundledDir).filter(name =>
      statSync(join(bundledDir, name)).isDirectory(),
    )
    expect(dirs.length).toBeGreaterThan(0)
    for (const dir of dirs) {
      const skillMd = readFileSync(join(bundledDir, dir, 'SKILL.md'), 'utf8')
      expect(skillMd.startsWith('---\n')).toBe(true)
      expect(skillMd).toMatch(new RegExp(`^name: ${dir}$`, 'm'))
    }
  })

  test('initBundledSkills registers every bundled skill folder', () => {
    initBundledSkills()
    expect(getBundledSkills().map(s => s.name)).toEqual(
      expect.arrayContaining([
        'keybindings-help',
        'init',
        'clean-agent-docs',
        'frontend-design',
        'debug',
        'lorem-ipsum',
        'skillify',
        'remember',
        'rust-anti-slop',
        'simplify',
        'batch',
        'dream',
        'loop',
      ]),
    )
  })

  test('frontmatter maps to the same Command fields as disk skills', () => {
    const keybindings = ensureBundledSkill(
      'keybindings-help',
      registerKeybindingsSkill,
    )
    expect(keybindings.userInvocable).toBe(false)
    expect(keybindings.isHidden).toBe(true)
    expect(keybindings.allowedTools).toEqual(['Read'])
    expect(keybindings.description).toContain('keybindings.json')

    const skillify = ensureBundledSkill('skillify', registerSkillifySkill)
    expect(skillify.disableModelInvocation).toBe(true)
    expect(skillify.argumentHint).toBe(
      '[description of the process you want to capture]',
    )
    expect(skillify.allowedTools).toEqual([
      'Read',
      'Write',
      'Edit',
      'AskUserQuestion',
      'Bash(mkdir:*)',
    ])

    const debug = ensureBundledSkill('debug', registerDebugSkill)
    expect(debug.disableModelInvocation).toBe(true)
    expect(debug.allowedTools).toEqual(['Read'])

    const init = ensureBundledSkill('init', registerInitSkill)
    expect(init.whenToUse).toContain('onboard a repository')

    const loop = ensureBundledSkill('loop', registerLoopSkill)
    expect(typeof loop.isEnabled).toBe('function')
  })

  test('args append by default and prepare placeholders are filled', async () => {
    const clean = ensureBundledSkill(
      'clean-agent-docs',
      registerCleanAgentDocsSkill,
    )
    const cleanText = await promptText(clean, 'focus on packages/AGENTS.md')
    expect(cleanText).toContain('ARGUMENTS: focus on packages/AGENTS.md')

    const simplify = ensureBundledSkill('simplify', registerSimplifySkill)
    const simplifyText = await promptText(simplify)
    expect(simplifyText).toContain('Use the Agent tool')
    expect(simplifyText).not.toContain('{{agentTool}}')

    const skillify = ensureBundledSkill('skillify', registerSkillifySkill)
    const skillifyText = await promptText(skillify, 'my flow')
    expect(skillifyText).not.toContain('{{userMessages}}')
    expect(skillifyText).not.toContain('{{userDescriptionBlock}}')
    expect(skillifyText).not.toContain('{{globalConfigDir}}')
    expect(skillifyText).toContain(
      'The user described this process as: "my flow"',
    )
  })

  test('dynamic skills use prepare and shortCircuit', async () => {
    const keybindings = ensureBundledSkill(
      'keybindings-help',
      registerKeybindingsSkill,
    )
    const kbText = await promptText(keybindings, 'rebind ctrl+s')
    expect(kbText).toContain('## Reserved Shortcuts')
    expect(kbText).toContain('| Context | Description |')
    expect(kbText).toContain('## Available Actions')
    expect(kbText).toContain('## User Request')
    expect(kbText).not.toContain('{{')

    const loop = ensureBundledSkill('loop', registerLoopSkill)
    const usage = await promptText(loop)
    expect(usage).toContain('Usage: /loop [interval] <prompt>')
    expect(usage).not.toContain('## Parsing')
    const loopText = await promptText(loop, '5m /standup')
    expect(loopText).toContain('CronCreate')
    expect(loopText).toContain('10m')
    expect(loopText).not.toContain('{{')

    const batch = ensureBundledSkill('batch', registerBatchSkill)
    expect(await promptText(batch)).toContain('Provide an instruction')
    const batchText = await promptText(batch, 'migrate x to y')
    // batch shortCircuits outside git repos or when background tasks are off.
    if (batchText.includes('# Batch')) {
      expect(batchText).toContain('migrate x to y')
      expect(batchText).not.toContain('{{')
    }

    const debug = ensureBundledSkill('debug', registerDebugSkill)
    const debugText = await promptText(debug, 'it broke')
    expect(debugText).toContain('# Debug Skill')
    expect(debugText).toContain('it broke')
    expect(debugText).not.toContain('{{')

    const dream = ensureBundledSkill('dream', registerDreamSkill)
    const dreamText = await promptText(dream)
    expect(dreamText).toContain('# Dream: Memory Consolidation')
    expect(dreamText).not.toContain('{{')
  })
})
