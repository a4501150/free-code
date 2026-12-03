import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'child_process'
import {
  applyLimiterStages,
  rewritePsRedirectsForDualWrite,
  rewriteRedirectsForDualWrite,
  stripTrailingOutputLimiters,
} from '../../src/utils/bash/outputCapture.js'
import { BashTool } from '../../src/tools/BashTool/BashTool.js'

describe('POSIX redirect dual-write', () => {
  test('no redirection passes through', () => {
    expect(rewriteRedirectsForDualWrite('ls -la | grep x')).toBeNull()
  })

  test('a single > target becomes a tee stage', () => {
    const r = rewriteRedirectsForDualWrite('echo hi > /tmp/out.log')
    expect(r).not.toBeNull()
    expect(r!.rewrittenCommand).toBe('echo hi | tee /tmp/out.log')
    expect(r!.targets).toEqual([
      { target: '/tmp/out.log', operator: '>', mode: 'tee' },
    ])
    expect(r!.harnessPath).toContain(r!.taskId)
  })

  test('>> maps to tee -a', () => {
    const r = rewriteRedirectsForDualWrite('echo hi >> /tmp/out.log')
    expect(r!.rewrittenCommand).toBe('echo hi | tee -a /tmp/out.log')
    expect(r!.targets).toEqual([
      { target: '/tmp/out.log', operator: '>>', mode: 'tee' },
    ])
  })

  test('a trailing redirect on a list binds to the list end', () => {
    // bash binds `> f` to `b`; the tee stage after `b` reproduces that.
    const r = rewriteRedirectsForDualWrite('a && b > f')
    expect(r!.rewrittenCommand).toBe('a && b | tee f')
  })

  test('a mid-list redirect tees per owning statement', () => {
    const r = rewriteRedirectsForDualWrite('a > f1 && b > f2')
    expect(r!.rewrittenCommand).toBe('a | tee f1 && b | tee f2')
    expect(r!.targets.every(t => t.mode === 'tee')).toBe(true)
  })

  test('compound and loop owners tee at statement end', () => {
    const group = rewriteRedirectsForDualWrite('{ echo a; } > f')
    expect(group!.rewrittenCommand).toBe('{ echo a; } | tee f')
    const loop = rewriteRedirectsForDualWrite(
      'for i in 1; do echo $i; done >> f',
    )
    expect(loop!.rewrittenCommand).toBe(
      'for i in 1; do echo $i; done | tee -a f',
    )
  })

  test('a heredoc owner tees right after the delimiter, before the body', () => {
    // The incident shape: `cat >> file <<'EOF'` used to append to the
    // harness capture file instead of the file, silently defeating the
    // write. Inserting after the BODY instead would break the terminator
    // line (`EOF | tee …` is not a delimiter) and tee would never run.
    const r = rewriteRedirectsForDualWrite(
      "cat >> tests/unit/x.test.ts <<'EOF'\nhello\nEOF",
    )
    expect(r!.rewrittenCommand).toBe(
      "cat <<'EOF' | tee -a tests/unit/x.test.ts\nhello\nEOF",
    )
  })

  test('a redirect after the heredoc start tees at the same point', () => {
    const r = rewriteRedirectsForDualWrite("cat <<'EOF' > f\nbody\nEOF")
    expect(r!.rewrittenCommand).toBe("cat <<'EOF' | tee f\nbody\nEOF")
  })

  test('a stacked heredoc declines — the stray second heredoc is an ERROR child', () => {
    // Tee-ing here would attach the second heredoc to the tee stage.
    const r = rewriteRedirectsForDualWrite("cat >> f <<'A' <<'B'")
    expect(r!.rewrittenCommand).toBe("cat >> f <<'A' <<'B'")
    expect(r!.targets).toEqual([
      { target: 'f', operator: '>>', mode: 'passthrough' },
    ])
  })

  test('2>&1 next to a tee target composes', () => {
    const r = rewriteRedirectsForDualWrite('cmd > f 2>&1')
    expect(r!.rewrittenCommand).toBe('cmd 2>&1 | tee f')
  })

  test('fd2 targets pass through unchanged', () => {
    const r = rewriteRedirectsForDualWrite('cmd 2> err.log')
    expect(r!.rewrittenCommand).toBe('cmd 2> err.log')
    expect(r!.targets).toEqual([
      { target: 'err.log', operator: '>', mode: 'passthrough' },
    ])
    const append = rewriteRedirectsForDualWrite('cmd 2>> err.log')
    expect(append!.rewrittenCommand).toBe('cmd 2>> err.log')
  })

  test('fd1 and fd2 redirects on one statement compose independently', () => {
    const r = rewriteRedirectsForDualWrite('cmd > out 2> err')
    expect(r!.rewrittenCommand).toBe('cmd 2> err | tee out')
    expect(r!.targets).toEqual([
      { target: 'out', operator: '>', mode: 'tee' },
      { target: 'err', operator: '>', mode: 'passthrough' },
    ])
  })

  test('two fd1 redirects on one statement decline together', () => {
    // bash applies only the last redirect; a tee chain would duplicate into
    // both files.
    const r = rewriteRedirectsForDualWrite('cmd > f1 > f2')
    expect(r!.rewrittenCommand).toBe('cmd > f1 > f2')
    expect(r!.targets.every(t => t.mode === 'passthrough')).toBe(true)
  })

  test('explicit fd1 (1>) tees like a bare >', () => {
    const r = rewriteRedirectsForDualWrite('cmd 1> f')
    expect(r!.rewrittenCommand).toBe('cmd | tee f')
  })

  test('a mid-pipeline redirect passes through — tee would feed the next stage', () => {
    const r = rewriteRedirectsForDualWrite('a > f | b')
    expect(r!.rewrittenCommand).toBe('a > f | b')
    expect(r!.targets).toEqual([
      { target: 'f', operator: '>', mode: 'passthrough' },
    ])
  })

  test('redirects nested in a substitution pass through; the outer one tees', () => {
    // Tee-ing `inner > f` would change the substitution's value.
    const r = rewriteRedirectsForDualWrite('echo x $(inner > f) > out')
    expect(r!.rewrittenCommand).toBe('echo x $(inner > f) | tee out')
    expect(r!.targets).toEqual([
      { target: 'f', operator: '>', mode: 'passthrough' },
      { target: 'out', operator: '>', mode: 'tee' },
    ])
  })

  test('a greedy multi-word redirect passes through (its span covers the extra words)', () => {
    const r = rewriteRedirectsForDualWrite('cmd >f a b c')
    expect(r!.rewrittenCommand).toBe('cmd >f a b c')
    expect(r!.targets).toEqual([
      { target: 'f', operator: '>', mode: 'passthrough' },
    ])
  })

  test('/dev/null is tee-able like any other target (capture keeps what the model discarded)', () => {
    const r = rewriteRedirectsForDualWrite('cmd > /dev/null')
    expect(r!.rewrittenCommand).toBe('cmd | tee /dev/null')
  })

  test('quoted or expanded targets are declined (output stays where the model aimed it)', () => {
    expect(rewriteRedirectsForDualWrite('echo hi > "$LOG"')).toBeNull()
    expect(rewriteRedirectsForDualWrite('echo hi > $HOME/out.log')).toBeNull()
    expect(rewriteRedirectsForDualWrite('echo hi > "out log.txt"')).toBeNull()
  })

  test('&> and >& merges are declined whole', () => {
    expect(rewriteRedirectsForDualWrite('cmd &> f')).toBeNull()
    expect(rewriteRedirectsForDualWrite('cmd 2>&1')).toBeNull()
  })

  test('fd2 /dev/null stays in the command text as written', () => {
    // The model silenced stderr explicitly — the harness no longer captures
    // it; the discard is the intent.
    const r = rewriteRedirectsForDualWrite(
      'make build > /tmp/a.log 2>/dev/null && make test >> /tmp/b.log',
    )
    expect(r!.rewrittenCommand).toBe(
      'make build 2>/dev/null | tee /tmp/a.log && make test | tee -a /tmp/b.log',
    )
    expect(r!.targets).toEqual([
      { target: '/tmp/a.log', operator: '>', mode: 'tee' },
      { target: '/dev/null', operator: '>', mode: 'passthrough' },
      { target: '/tmp/b.log', operator: '>>', mode: 'tee' },
    ])
  })

  test('multi-byte characters before the redirect splice at the right offset', () => {
    const r = rewriteRedirectsForDualWrite('echo —em dash— > out.log')
    expect(r!.rewrittenCommand).toBe('echo —em dash— | tee out.log')
  })

  test('every tee-transformed command is valid bash (bash -n corpus)', () => {
    const corpus = [
      'echo hi > /tmp/out.log',
      'echo hi >> /tmp/out.log',
      'a && b > f',
      'a > f1 && b > f2',
      '{ echo a; } > f',
      'for i in 1; do echo $i; done > f',
      "cat >> f <<'EOF'\nhello\nEOF",
      "cat <<'EOF' > f\nbody\nEOF",
      'cmd > f 2>&1',
      'cmd 1> f',
      'cmd > /dev/null',
      'echo —em dash— > out.log',
      'echo x $(inner > f) > out',
    ]
    for (const command of corpus) {
      const r = rewriteRedirectsForDualWrite(command)
      expect(r).not.toBeNull()
      const check = spawnSync('bash', ['-n'], { input: r!.rewrittenCommand })
      // Warnings (e.g. "here-document delimited by end-of-file") exit 0 —
      // assert the stderr is clean too, so a broken heredoc terminator can
      // never pass silently.
      expect(
        `${command} → ${r!.rewrittenCommand}: ${check.stderr.toString()}`,
      ).toBe(`${command} → ${r!.rewrittenCommand}: `)
      expect(check.status).toBe(0)
    }
  })
})

describe('PowerShell redirect dual-write', () => {
  test('no redirection passes through', () => {
    expect(rewritePsRedirectsForDualWrite('Get-Process')).toBeNull()
  })

  test('plain and appending file targets become Tee-Object stages', () => {
    const r = rewritePsRedirectsForDualWrite('build > out.log; test >> err.log')
    expect(r).not.toBeNull()
    expect(r!.rewrittenCommand).toBe(
      'build | Tee-Object -FilePath out.log; test | Tee-Object -Append -FilePath err.log',
    )
    expect(r!.targets).toEqual([
      { target: 'out.log', operator: '>', mode: 'tee' },
      { target: 'err.log', operator: '>>', mode: 'tee' },
    ])
  })

  test('fd-digit forms pass through unchanged', () => {
    const r = rewritePsRedirectsForDualWrite('build 2> err.log')
    expect(r!.rewrittenCommand).toBe('build 2> err.log')
    expect(r!.targets).toEqual([
      { target: 'err.log', operator: '>', mode: 'passthrough' },
    ])
  })

  test('a pipe after the redirect within the statement declines', () => {
    const r = rewritePsRedirectsForDualWrite('cmd > f | next')
    expect(r!.rewrittenCommand).toBe('cmd > f | next')
    expect(r!.targets[0]!.mode).toBe('passthrough')
  })

  test('a pipe in a later statement does not block the transform', () => {
    const r = rewritePsRedirectsForDualWrite('cmd > f; other | x')
    expect(r!.rewrittenCommand).toBe('cmd | Tee-Object -FilePath f; other | x')
  })

  test('2>&1 merges and quoted targets are left alone', () => {
    const merge = rewritePsRedirectsForDualWrite('build 2>&1 | Write-Host')
    expect(merge).toBeNull()
    const quoted = rewritePsRedirectsForDualWrite('build > "out.log"')
    expect(quoted).toBeNull()
  })
})

describe('Bash result footer', () => {
  const map = (data: Record<string, unknown>) =>
    BashTool.mapToolResultToToolResultBlockParam(data as never, 'toolu_test')
      .content as string

  test('successful foreground result LEADS with the exit/path header', () => {
    const out = map({
      stdout: 'hello',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b1.output',
      exitCode: 0,
    })
    expect(out).toContain('[exit 0 · full output: /tmp/tasks/b1.output]')
    expect(out.startsWith('[exit 0 · full output: /tmp/tasks/b1.output]')).toBe(
      true,
    )
  })

  test('non-zero exit gets the footer with no separate Exit-code line', () => {
    const out = map({
      stdout: 'boom',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b2.output',
      exitCode: 7,
    })
    expect(out).toContain('[exit 7 · full output: /tmp/tasks/b2.output]')
    expect(out).not.toContain('Exit code 7')
  })

  test('a tee dual-write is reported with its target', () => {
    const out = map({
      stdout: '',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b3.output',
      exitCode: 0,
      redirectRewritten: {
        harnessPath: '/tmp/tasks/b3.output',
        targets: [
          { target: '/tmp/model.log', operator: '>', mode: 'tee' as const },
        ],
      },
    })
    expect(out).toContain(
      '[redirect dual-write: /tmp/model.log written as requested; the full stream is also captured above]',
    )
    expect(out).toContain('[exit 0 · full output: /tmp/tasks/b3.output]')
    // Header order: the escape hatch before the notice and the output.
    expect(out.indexOf('[exit 0') < out.indexOf('[redirect dual-write')).toBe(
      true,
    )
  })

  test('passthrough redirects are reported as not captured', () => {
    const out = map({
      stdout: '',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b3.output',
      exitCode: 0,
      redirectRewritten: {
        harnessPath: '/tmp/tasks/b3.output',
        targets: [
          { target: 'err.log', operator: '>', mode: 'passthrough' as const },
          { target: 'out.log', operator: '>', mode: 'tee' as const },
        ],
      },
    })
    expect(out).toContain(
      '[redirects left as written: output went to err.log, not captured]',
    )
    expect(out).toContain(
      '[redirect dual-write: out.log written as requested; the full stream is also captured above]',
    )
  })

  test('a stripped trailing stage is reported as applied to the inline result', () => {
    const out = map({
      stdout: 'c\nd\n',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b5.output',
      exitCode: 0,
      limiterStripped: true,
    })
    expect(out).toContain(
      '[trailing tail/head/grep applied to your inline result; the complete stream is in the file above]',
    )
    const listed = map({
      stdout: 'c\nd\n',
      stderr: '',
      interrupted: false,
      outputPath: '/tmp/tasks/b5.output',
      exitCode: 0,
      limiterStripped: true,
      limiterListCommand: true,
    })
    expect(listed).toContain(
      '[trailing tail/head/grep applied to the COMBINED output of every command in your line — not only the last; the complete stream is in the file above]',
    )
  })

  test('backgrounded results carry no footer (launch line names the file)', () => {
    const out = map({
      stdout: '',
      stderr: '',
      interrupted: false,
      exitCode: 0,
      backgroundTaskId: 'b4',
    })
    expect(out).not.toContain('[exit')
    expect(out).toContain('Command running in background with ID: b4')
  })
})

describe('Trailing tail/head strip', () => {
  const stripCmd = (cmd: string) => stripTrailingOutputLimiters(cmd)

  test('strips a trailing tail and reports its stage', () => {
    const r = stripCmd('bun run verify 2>&1 | tail -8')
    expect(r!.strippedCommand).toBe('bun run verify 2>&1')
    expect(r!.stages).toEqual([{ tool: 'tail', lines: 8 }])
  })

  test('strips bare tail and -n forms (both default to 10 lines)', () => {
    expect(stripCmd('make test | tail')!.strippedCommand).toBe('make test')
    expect(stripCmd('make test | tail')!.stages).toEqual([
      { tool: 'tail', lines: 10 },
    ])
    expect(stripCmd('make test | tail -n 20')!.strippedCommand).toBe(
      'make test',
    )
    expect(stripCmd('make test | tail -n 20')!.stages).toEqual([
      { tool: 'tail', lines: 20 },
    ])
    expect(stripCmd('make test | tail -n20')!.stages).toEqual([
      { tool: 'tail', lines: 20 },
    ])
  })

  test('strips trailing head stages', () => {
    expect(stripCmd('rg pattern src | head -5')!.strippedCommand).toBe(
      'rg pattern src',
    )
    expect(stripCmd('rg pattern src | head -5')!.stages).toEqual([
      { tool: 'head', lines: 5 },
    ])
    expect(stripCmd('rg pattern src | head')!.stages).toEqual([
      { tool: 'head', lines: 10 },
    ])
  })

  test('chains strip every stage and report them in pipeline order', () => {
    const chain = stripCmd('cmd | tail -20 | head -5')
    expect(chain!.strippedCommand).toBe('cmd')
    // Pipeline order, not strip order (rightmost is stripped first):
    // `tail -20 | head -5` = first 5 of the last 20 lines.
    expect(chain!.stages).toEqual([
      { tool: 'tail', lines: 20 },
      { tool: 'head', lines: 5 },
    ])
    const nested = stripCmd('cmd | grep x | tail -3 | tail -2')
    expect(nested!.strippedCommand).toBe('cmd | grep x')
    expect(nested!.stages).toEqual([
      { tool: 'tail', lines: 3 },
      { tool: 'tail', lines: 2 },
    ])
  })

  test('non-limiter tails are left untouched', () => {
    // follow mode, byte counts, file operands, from-line offsets
    expect(stripCmd('cmd | tail -f')).toBeNull()
    expect(stripCmd('cmd | tail -c 100')).toBeNull()
    expect(stripCmd('cmd | tail /var/log/syslog')).toBeNull()
    expect(stripCmd('cmd | tail -n +5')).toBeNull()
    expect(stripCmd('cmd | tail -q -5')).toBeNull()
    expect(stripCmd('cmd | tail -5 > /tmp/x')).toBeNull()
  })

  test('a non-limiter last stage with an earlier tail declines', () => {
    // Stripping only the grep would change what tail delivers; the whole
    // pipeline must keep running as written.
    expect(stripCmd('cmd | tail -3 | grep ERROR')).toBeNull()
  })

  test('pipes inside command substitutions decline naturally', () => {
    // The rightmost pipe is inside $(): the trailing text carries the closing
    // paren, fails the strict form, and the command runs untouched.
    expect(stripCmd('echo $(a | tail -8)')).toBeNull()
    expect(stripCmd('echo $(a | tail) | tail -3')!.strippedCommand).toBe(
      'echo $(a | tail)',
    )
  })

  test('no pipeline or single-segment commands decline', () => {
    expect(stripCmd('tail -8')).toBeNull()
    expect(stripCmd('ls -la')).toBeNull()
  })

  test('multi-byte characters before the strip keep offsets correct', () => {
    const cmd = 'echo "caf\u00e9 — done" | tail -2'
    expect(stripCmd(cmd)!.strippedCommand).toBe('echo "caf\u00e9 — done"')
  })

  test('strips a strict trailing grep with -E', () => {
    const r = stripCmd("make | grep -E 'err|FAILED'")
    expect(r!.strippedCommand).toBe('make')
    expect(r!.stages).toEqual([
      {
        tool: 'grep',
        pattern: 'err|FAILED',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
    ])
  })

  test('strips -F, -i, -v and combined flag forms', () => {
    expect(stripCmd('make | grep -F "error:"')!.stages).toEqual([
      {
        tool: 'grep',
        pattern: 'error:',
        fixed: true,
        ignoreCase: false,
        invert: false,
      },
    ])
    expect(stripCmd('make | grep -iE warning')!.stages).toEqual([
      {
        tool: 'grep',
        pattern: 'warning',
        fixed: false,
        ignoreCase: true,
        invert: false,
      },
    ])
    expect(stripCmd('make | grep -v -E "^(cc|gcc)"')!.stages).toEqual([
      {
        tool: 'grep',
        pattern: '^(cc|gcc)',
        fixed: false,
        ignoreCase: false,
        invert: true,
      },
    ])
    expect(stripCmd("make | grep -ivE 'info'")!.stages).toEqual([
      {
        tool: 'grep',
        pattern: 'info',
        fixed: false,
        ignoreCase: true,
        invert: true,
      },
    ])
  })

  test('grep chains with tail/head in pipeline order', () => {
    const r = stripCmd('cmd | grep -E x | tail -20')
    expect(r!.strippedCommand).toBe('cmd')
    expect(r!.stages).toEqual([
      {
        tool: 'grep',
        pattern: 'x',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
      { tool: 'tail', lines: 20 },
    ])
    const r2 = stripCmd('cmd | tail -100 | grep -F error')
    expect(r2!.stages).toEqual([
      { tool: 'tail', lines: 100 },
      {
        tool: 'grep',
        pattern: 'error',
        fixed: true,
        ignoreCase: false,
        invert: false,
      },
    ])
  })

  test('translates POSIX bracket classes at strip time', () => {
    expect(stripCmd("cmd | grep -E '[[:digit:]]+ err'")!.stages).toEqual([
      {
        tool: 'grep',
        pattern: '[0-9]+ err',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
    ])
  })

  test('non-strict greps run as written', () => {
    // bare pattern (BRE), other flags, file operands, both -E and -F,
    // invalid regex, unknown POSIX class, lookaround, $-laden double quotes
    expect(stripCmd('cmd | grep error')).toBeNull()
    expect(stripCmd('cmd | grep -n error')).toBeNull()
    expect(stripCmd('cmd | grep -c error')).toBeNull()
    expect(stripCmd("cmd | grep -E 'x' extra.txt")).toBeNull()
    expect(stripCmd('cmd | grep -E -F x')).toBeNull()
    expect(stripCmd("cmd | grep -E '('")).toBeNull()
    expect(stripCmd('cmd | grep -E "[[:weird:]]"')).toBeNull()
    expect(stripCmd('cmd | grep -E "(?=x)"')).toBeNull()
    expect(stripCmd('cmd | grep -E "$VAR"')).toBeNull()
  })

  test('command lists flag listCommand; single pipelines and groups do not', () => {
    expect(stripCmd('echo a; seq | head -3')!.listCommand).toBe(true)
    expect(stripCmd('echo a && seq | tail -3')!.listCommand).toBe(true)
    expect(stripCmd('seq | head -3')!.listCommand).toBe(false)
    expect(stripCmd('(echo a; seq) | head -3')!.listCommand).toBe(false)
    expect(stripCmd('echo $(a | tail) | tail -3')!.listCommand).toBe(false)
  })
})

describe('Limiter stage application (delivery window)', () => {
  const apply = (
    text: string,
    stages: Array<{ tool: 'tail' | 'head'; lines: number }>,
    maxChars = 30_000,
  ) => applyLimiterStages(text, stages, maxChars)

  test('tail delivers the last N lines, trailing newline preserved', () => {
    expect(apply('a\nb\nc\nd\n', [{ tool: 'tail', lines: 2 }])).toBe('c\nd\n')
  })

  test('head delivers the first N lines', () => {
    expect(apply('a\nb\nc\nd\n', [{ tool: 'head', lines: 2 }])).toBe('a\nb\n')
  })

  test('chains apply in pipeline order', () => {
    // `| tail -20 | head -5` — first 5 of the last 20.
    const lines = Array.from({ length: 30 }, (_, i) => `l${i + 1}`).join('\n')
    expect(
      apply(`${lines}\n`, [
        { tool: 'tail', lines: 20 },
        { tool: 'head', lines: 5 },
      ]),
    ).toBe('l11\nl12\nl13\nl14\nl15\n')
  })

  test('windows larger than the text deliver everything', () => {
    expect(apply('a\nb\n', [{ tool: 'tail', lines: 50 }])).toBe('a\nb\n')
    expect(apply('a\nb\n', [{ tool: 'head', lines: 50 }])).toBe('a\nb\n')
  })

  test('over-cap windows preserve the end for tail, the start for head', () => {
    const big = `${'x'.repeat(20)}\n`.repeat(10) // 210 chars
    const tail = apply(big, [{ tool: 'tail', lines: 10 }], 50)
    expect(tail.length).toBe(50)
    expect(tail.endsWith('x\n')).toBe(true) // the END lines, not the head
    const head = apply(big, [{ tool: 'head', lines: 10 }], 50)
    expect(head.length).toBe(50)
    expect(head.startsWith('xxxx')).toBe(true) // the START lines
  })

  test('no stages is a passthrough', () => {
    expect(apply('anything', [])).toBe('anything')
  })

  test('grep stages filter lines (regex, fixed, ignoreCase, invert)', () => {
    const text = 'ok\nerror one\nfine\nERROR two\nerr three\n'
    const re = applyLimiterStages(text, [
      {
        tool: 'grep',
        pattern: 'error',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
    ])
    expect(re).toBe('error one\n')
    const reI = applyLimiterStages(text, [
      {
        tool: 'grep',
        pattern: 'error',
        fixed: false,
        ignoreCase: true,
        invert: false,
      },
    ])
    expect(reI).toBe('error one\nERROR two\n')
    const fixed = applyLimiterStages(text, [
      {
        tool: 'grep',
        pattern: 'ERROR',
        fixed: true,
        ignoreCase: false,
        invert: false,
      },
    ])
    expect(fixed).toBe('ERROR two\n')
    const invert = applyLimiterStages(text, [
      {
        tool: 'grep',
        pattern: 'error',
        fixed: false,
        ignoreCase: false,
        invert: true,
      },
    ])
    expect(invert).toBe('ok\nfine\nERROR two\nerr three\n')
  })

  test('grep chains with windows in pipeline order', () => {
    const text = 'e1\nok\ne2\nok\ne3\n'
    // `| grep -E ^e | tail -2` — last 2 matching lines.
    const a = applyLimiterStages(text, [
      {
        tool: 'grep',
        pattern: '^e',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
      { tool: 'tail', lines: 2 },
    ])
    expect(a).toBe('e2\ne3\n')
    // `| tail -2 | grep ^e` — matches within the last 2 lines only.
    const b = applyLimiterStages(text, [
      { tool: 'tail', lines: 2 },
      {
        tool: 'grep',
        pattern: '^e',
        fixed: false,
        ignoreCase: false,
        invert: false,
      },
    ])
    expect(b).toBe('e3\n')
  })

  test('over-cap grep-only results keep the start', () => {
    const big = `${'match x'.repeat(3)}\n`.repeat(10) // 300 chars
    const out = applyLimiterStages(
      big,
      [
        {
          tool: 'grep',
          pattern: 'match',
          fixed: false,
          ignoreCase: false,
          invert: false,
        },
      ],
      50,
    )
    expect(out.length).toBe(50)
    expect(out.startsWith('match')).toBe(true)
  })
})
