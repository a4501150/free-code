/**
 * The assistant child's spawn flags: permission checks are bypassed by
 * default (nobody is attached to answer its prompts), swappable through
 * assistant.dangerouslySkipPermissions without any CLI parameter.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  setConfigDirOverride,
  getConfigDirOverride,
} from '../../src/utils/envUtils.js'

const { resetSettingsCache } =
  await import('../../src/utils/settings/settingsCache.js')

const { assistantWorkspaceDir, bootstrapAssistantSession } =
  await import('../../src/webui/gateway/assistantSession.js')
const configModule = await import('../../src/utils/config.js')
const { SettingsSchema } = await import('../../src/utils/settings/types.js')

type StartOptions = {
  cwd: string
  resumeSessionId?: string
  extraArgs?: string[]
}

let started: StartOptions[]

function fakeChildren(): Parameters<typeof bootstrapAssistantSession>[0] {
  return {
    start: async (options: StartOptions) => {
      started.push(options)
      return {
        pid: 1,
        processKey: '1:x',
        cwd: options.cwd,
        sessionId: 'session',
      }
    },
    stop: () => false,
    stopAll: () => {},
    owns: () => false,
  } as Parameters<typeof bootstrapAssistantSession>[0]
}

let configDir: string

async function setTestSettings(settings: Record<string, unknown>) {
  await writeFile(join(configDir, 'freecode.json'), JSON.stringify(settings))
  resetSettingsCache()
}

beforeEach(async () => {
  started = []
  configModule.resetTrustDialogAcceptedCacheForTesting()
  configDir = await mkdtemp(join(tmpdir(), 'assistant-spawn-'))
  setConfigDirOverride(configDir)
  await setTestSettings({})
})

afterEach(async () => {
  setConfigDirOverride(null)
  await rm(configDir, { recursive: true, force: true })
  resetSettingsCache()
})

describe('bootstrapAssistantSession spawn flags', () => {
  test('spawns with bypass permissions by default', async () => {
    const child = await bootstrapAssistantSession(fakeChildren())
    expect(child).not.toBeNull()
    expect(started[0]!.extraArgs).toContain('--assistant')
    expect(started[0]!.extraArgs).toContain('--dangerously-skip-permissions')
  })

  test('assistant.dangerouslySkipPermissions: false keeps it gated', async () => {
    await setTestSettings({ assistant: { dangerouslySkipPermissions: false } })
    await bootstrapAssistantSession(fakeChildren())
    expect(started[0]!.extraArgs).toContain('--assistant')
    expect(started[0]!.extraArgs).not.toContain(
      '--dangerously-skip-permissions',
    )
  })

  test('assistant.enabled: false starts nothing', async () => {
    await setTestSettings({ assistant: { enabled: false } })
    expect(await bootstrapAssistantSession(fakeChildren())).toBeNull()
    expect(started).toHaveLength(0)
  })

  test('settings schema accepts the opt-out key', () => {
    expect(
      SettingsSchema()
        .strict()
        .safeParse({
          assistant: { dangerouslySkipPermissions: false },
        }).success,
    ).toBe(true)
  })
})

/**
 * The headless child gates assistant-mode activation on a persisted trust
 * record and has no UI to accept the dialog, so bootstrap writes one for the
 * assistant workspace before spawning.
 */
describe('bootstrapAssistantSession workspace trust', () => {
  test('persists trust for the assistant workspace before spawning', async () => {
    expect(configModule.isPathTrusted(assistantWorkspaceDir())).toBe(false)
    const child = await bootstrapAssistantSession(fakeChildren())
    expect(child).not.toBeNull()
    expect(configModule.isPathTrusted(assistantWorkspaceDir())).toBe(true)
  })

  test('the opt-out starts nothing and writes no trust record', async () => {
    await setTestSettings({ assistant: { enabled: false } })
    await bootstrapAssistantSession(fakeChildren())
    expect(configModule.isPathTrusted(assistantWorkspaceDir())).toBe(false)
  })
})
