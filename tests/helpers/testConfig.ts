import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getConfigDirOverride,
  setConfigDirOverride,
} from '../../src/utils/envUtils.js'
import { MODEL_SETTINGS_KEYS } from '../../src/utils/settings/modelSettingsKeys.js'
import { resetSettingsCache } from '../../src/utils/settings/settingsCache.js'

export type TestConfig = {
  dir: string
  set: (settings: Record<string, unknown>) => void
  writeRaw: (fileName: string, content: string) => void
  restore: () => void
}

export function writeTestSettings(
  dir: string,
  settings: Record<string, unknown>,
): void {
  const freecode: Record<string, unknown> = {}
  const modelSettings: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(settings)) {
    if (MODEL_SETTINGS_KEYS.has(key)) {
      modelSettings[key] = value
    } else {
      freecode[key] = value
    }
  }
  writeFileSync(join(dir, 'freecode.json'), JSON.stringify(freecode, null, 2))
  if (Object.keys(modelSettings).length > 0) {
    writeFileSync(
      join(dir, 'modelSettings.json'),
      JSON.stringify(modelSettings, null, 2),
    )
  } else {
    rmSync(join(dir, 'modelSettings.json'), { force: true })
  }
  resetSettingsCache()
}

export function setupTestConfig(
  initialSettings: Record<string, unknown> = {},
): TestConfig {
  const previous = getConfigDirOverride()
  const dir = mkdtempSync(join(tmpdir(), 'freecode-test-config-'))
  setConfigDirOverride(dir)
  writeTestSettings(dir, initialSettings)
  return {
    dir,
    set(settings) {
      writeTestSettings(dir, settings)
    },
    writeRaw(fileName, content) {
      writeFileSync(join(dir, fileName), content)
      resetSettingsCache()
    },
    restore() {
      resetSettingsCache()
      setConfigDirOverride(previous)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
