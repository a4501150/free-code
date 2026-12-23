import { describe, expect, test } from 'bun:test'
import { formatInvocationCommand } from '../../src/utils/invocationCommand.js'

describe('formatInvocationCommand', () => {
  test('keeps the invoked name of a compiled binary', () => {
    expect(
      formatInvocationCommand({
        argv0: './cli-dev',
        argv: ['bun', '/$bunfs/root/cli-dev'],
        execPath: '/Users/me/src/free-code/cli-dev',
        bundled: true,
        cwd: '/Users/me/src/free-code',
      }),
    ).toBe('./cli-dev')
  })

  test('keeps PATH aliases and quotes names with spaces', () => {
    expect(
      formatInvocationCommand({
        argv0: 'cli-dev',
        argv: ['bun', '/$bunfs/root/cli-dev'],
        execPath: '/opt/bin/cli-dev',
        bundled: true,
        cwd: '/tmp',
      }),
    ).toBe('cli-dev')
    expect(
      formatInvocationCommand({
        argv0: '/opt/my tools/cli-dev',
        argv: ['bun', '/$bunfs/root/cli-dev'],
        execPath: '/opt/my tools/cli-dev',
        bundled: true,
        cwd: '/tmp',
      }),
    ).toBe("'/opt/my tools/cli-dev'")
  })

  test('falls back to execPath when argv0 is the bun runtime', () => {
    expect(
      formatInvocationCommand({
        argv0: 'bun',
        argv: ['bun', '/$bunfs/root/cli-dev'],
        execPath: '/opt/bin/cli-dev',
        bundled: true,
        cwd: '/tmp',
      }),
    ).toBe('/opt/bin/cli-dev')
  })

  test('rebuilds the bun run command in script mode', () => {
    expect(
      formatInvocationCommand({
        argv0: 'bun',
        argv: ['/Users/me/.bun/bin/bun', '/repo/src/entrypoints/cli.tsx'],
        execPath: '/Users/me/.bun/bin/bun',
        bundled: false,
        cwd: '/repo',
      }),
    ).toBe('bun run src/entrypoints/cli.tsx')
  })

  test('uses the absolute script path when it is outside cwd', () => {
    expect(
      formatInvocationCommand({
        argv0: 'bun',
        argv: ['/Users/me/.bun/bin/bun', '/repo/src/entrypoints/cli.tsx'],
        execPath: '/Users/me/.bun/bin/bun',
        bundled: false,
        cwd: '/tmp',
      }),
    ).toBe('bun run /repo/src/entrypoints/cli.tsx')
  })

  test('falls back to claude with no invocation info', () => {
    expect(
      formatInvocationCommand({
        argv0: '',
        argv: [],
        execPath: '',
        bundled: false,
        cwd: '/tmp',
      }),
    ).toBe('claude')
  })
})
