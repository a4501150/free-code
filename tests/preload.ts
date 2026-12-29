import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { setConfigDirOverride } from '../src/utils/envUtils.js'

/**
 * `MACRO.*` is a build-time define (scripts/build.ts), so source-level tests
 * that reach code reading it would throw ReferenceError. Supply the same shape
 * with placeholder values.
 */
const globals = globalThis as { MACRO?: Record<string, string> }
globals.MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: '1970-01-01T00:00:00.000Z',
  PACKAGE_URL: 'free-code',
  FEEDBACK_CHANNEL: 'github',
  ISSUES_EXPLAINER: '',
  VERSION_CHANGELOG: '',
  GITHUB_REPO: '',
}

// Keep every unit test isolated from the developer's real ~/.freecode config
// and transcripts, including tests that exercise session persistence.
const testConfigDir = mkdtempSync(join(tmpdir(), 'freecode-test-config-'))
setConfigDirOverride(testConfigDir)
process.on('exit', () => {
  rmSync(testConfigDir, { recursive: true, force: true })
})
