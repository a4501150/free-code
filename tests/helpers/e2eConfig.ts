import { readFileSync } from 'fs'
import { join } from 'path'
import { MODEL_SETTINGS_KEYS } from '../../src/utils/settings/modelSettingsKeys.js'

const FIXTURE_DIR = join(import.meta.dir, '..', 'fixtures', 'e2e')

function readFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8')) as Record<
    string,
    unknown
  >
}

export function loadE2EConfigFixture(): {
  freecode: Record<string, unknown>
  modelSettings: Record<string, unknown>
  state: Record<string, unknown>
} {
  return {
    freecode: readFixture('freecode.json'),
    modelSettings: readFixture('modelSettings.json'),
    state: readFixture('state.json'),
  }
}

export function buildE2ESeedConfig(options: {
  serverUrl: string
  apiKey: string
  projects: Record<string, { hasTrustDialogAccepted: boolean }>
  settings?: Record<string, unknown>
}): {
  freecode: Record<string, unknown>
  modelSettings: Record<string, unknown>
  state: Record<string, unknown>
} {
  const fixture = loadE2EConfigFixture()
  const freecode = { ...fixture.freecode }
  const modelSettings = structuredClone(fixture.modelSettings)
  const state = {
    ...fixture.state,
    customApiKeyResponses: {
      ...(fixture.state.customApiKeyResponses as Record<string, unknown>),
      approved: [options.apiKey.slice(-20)],
    },
    projects: options.projects,
  }

  if (!options.settings || !('providers' in options.settings)) {
    const providers = modelSettings.providers as Record<string, any>
    providers['test-anthropic'].baseUrl = options.serverUrl
    providers['test-anthropic'].auth.apiKey.key = options.apiKey
  }
  if (options.settings && 'providers' in options.settings) {
    delete modelSettings.providers
    delete modelSettings.model
  }

  for (const [key, value] of Object.entries(options.settings ?? {})) {
    if (MODEL_SETTINGS_KEYS.has(key)) {
      modelSettings[key] = value
    } else {
      freecode[key] = value
    }
  }
  return { freecode, modelSettings, state }
}
