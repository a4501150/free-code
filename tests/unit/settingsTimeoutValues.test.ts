import { describe, expect, test } from 'bun:test'
import {
  getNumericSettingPatch,
  getNumericSettingSubmenu,
  getNumericSettingValues,
  validateNumericSettingInput,
} from '../../src/components/panels/SettingsDialog/configSettingsModel.js'

describe('timeout numeric settings', () => {
  test('resolve setting ids to numeric submenus', () => {
    expect(getNumericSettingSubmenu('requestTimeout')).toBe('RequestTimeout')
    expect(getNumericSettingSubmenu('streamIdleTimeout')).toBe(
      'StreamIdleTimeout',
    )
    expect(getNumericSettingSubmenu('autoCompactBuffer')).toBe(
      'AutoCompactBuffer',
    )
    expect(getNumericSettingSubmenu('theme')).toBeNull()
  })

  test('display defaults and overrides in seconds', () => {
    expect(getNumericSettingValues(undefined).RequestTimeout).toBe(300)
    expect(getNumericSettingValues(undefined).StreamIdleTimeout).toBe(180)
    expect(
      getNumericSettingValues({
        requestTimeoutMs: 60_000,
        streamIdleTimeoutMs: 5_000,
      }),
    ).toMatchObject({ RequestTimeout: 60, StreamIdleTimeout: 5 })
  })

  test('validate positive whole seconds', () => {
    expect(validateNumericSettingInput('300', 'RequestTimeout')).toEqual({
      parsed: 300,
    })
    expect(validateNumericSettingInput('0', 'StreamIdleTimeout')).toEqual({
      error: 'Enter 1 or more seconds.',
    })
    expect(validateNumericSettingInput('1.5', 'RequestTimeout')).toEqual({
      error: 'Enter a whole number.',
    })
    expect(validateNumericSettingInput('9999999', 'RequestTimeout')).toEqual({
      error: 'Enter 2147483 or less.',
    })
  })

  test('persist timeout patches in milliseconds', () => {
    expect(getNumericSettingPatch('RequestTimeout', 120)).toEqual({
      requestTimeoutMs: 120_000,
    })
    expect(getNumericSettingPatch('StreamIdleTimeout', 15)).toEqual({
      streamIdleTimeoutMs: 15_000,
    })
  })
})
