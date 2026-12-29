import { describe, test, expect } from 'bun:test'
import { parseManualAuthCodeInput } from '../../src/services/oauth/client.js'

describe('parseManualAuthCodeInput', () => {
  test('parses code#state', () => {
    expect(parseManualAuthCodeInput('abc123#state456')).toEqual({
      code: 'abc123',
      state: 'state456',
    })
  })
  test('parses a full redirect URL with query params', () => {
    expect(
      parseManualAuthCodeInput(
        'http://127.0.0.1:1455/auth/callback?code=c1&state=s1',
      ),
    ).toEqual({ code: 'c1', state: 's1' })
  })
  test('parses a redirect URL with fragment params', () => {
    expect(
      parseManualAuthCodeInput(
        'https://platform.claude.com/oauth/code/callback#code=c2&state=s2',
      ),
    ).toEqual({ code: 'c2', state: 's2' })
  })
  test('parses a bare code', () => {
    expect(parseManualAuthCodeInput('only-code')).toEqual({ code: 'only-code' })
  })
  test('returns null for a redirect URL without a code', () => {
    expect(
      parseManualAuthCodeInput(
        'http://127.0.0.1:1455/auth/callback?error=access_denied',
      ),
    ).toBeNull()
  })
})
