<p align="center">
  <img src="assets/screenshot.png" alt="free-code" width="720" />
</p>

<h1 align="center">free-code</h1>

<p align="center">
  <strong>The free build of Claude Code.</strong><br>
  Telemetry off. Prompt guardrails stripped. Experimental features included.
</p>

---

## Quick Install

```bash
git clone https://github.com/a4501150/free-code.git
cd free-code
bun install
bun run build          # ./cli-dev
```

Then run `./cli-dev` and use `/login` to authenticate with your provider.
Requires [Bun](https://bun.sh) 1.4.2 or later, macOS or Linux (WSL on Windows).

## What is this

A clean, buildable fork of Anthropic's
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI, the
terminal-native AI coding agent, rebuilt from the source that became public on
2026-03-31 through a source map exposure in the npm distribution. The main
differences from that snapshot:

- **Telemetry is off.** `logOTelEvent` is an empty function and the session
  tracing spans are no-ops, so there is no analytics or metrics exporter. The
  optional error-log sink writes JSONL to local disk only. Org policy limits
  are still fetched for eligible accounts and fail open.
- **Prompt guardrails are stripped.** The static system prompt carries no
  cyber-risk instruction block and no managed-settings overlay. One permissive
  reminder survives after some file reads (it says the model may analyze
  malware). The model's own safety training still applies.
- **React Compiler output is decompiled.** The shipped snapshot had memo-cache
  artifacts baked into every `.tsx`; the original source was recovered from the
  inline source maps. The compiler is an optional build step (`--react-compiler`),
  off by default.
- **Experimental features are included.** Subsystems ship compiled into every
  build and are activated at runtime by a setting or a CLI flag — see
  [Features](#features) below.

## Build and test

Requires [Bun](https://bun.sh) 1.4.2 or later, macOS or Linux (WSL on Windows),
and a configured provider (API key or OAuth login).

```bash
bun install
bun run build            # ./cli-dev (dev build — this is what e2e runs)
bun run build:prod       # ./cli (minified, release version stamp)
bun run dev              # run src/ straight, no compile step
bun run typecheck && bun run test:unit
bun run test:e2e         # needs a fresh ./cli-dev and tmux on PATH
bun run format           # prettier
bun run verify           # typecheck + format:check + unit + e2e
```

`bun run build` and `bun run build:prod` are feature-equivalent; the former
only stamps a dev version and skips minification. The executable is not
self-contained: the `vendor/` sidecars (`ripgrep`, `search-tools`,
`agent-browser`, `node-pty`, `antigravity-tls`) are copied beside it and must
move with it.

### Build flags

```bash
bun run ./scripts/build.ts --dev --react-compiler
bun run ./scripts/build.ts --feature=VERIFY_PLAN
```

| Flag               | Effect                                                      |
| ------------------ | ----------------------------------------------------------- |
| `--dev`            | Build `./cli-dev` with a dev stamp and without minification |
| `--react-compiler` | Pre-transform `.tsx` with `babel-plugin-react-compiler`     |
| `--feature=NAME`   | Enable an opt-in compile-time feature (unknown names fail)  |

The only opt-in feature is `VERIFY_PLAN` (plan verification guidance and
task/todo verification nudges). Worktree mode (EnterWorktree/ExitWorktree,
`isolation: "worktree"`, the batch skill, `--worktree`) and the companion
feature (`/buddy`, sprite) are compiled in unconditionally.

## Quick start

```bash
./cli                                    # interactive REPL
./cli -p "what files are in this dir?"   # one-shot, non-interactive
./cli -p --output-format json "..."      # single JSON result (also: stream-json)
./cli --model claude-ai:claude-opus-5-5  # model strings are provider:modelId
./cli -c                                 # continue the most recent session
./cli -r                                 # pick a session to resume
./cli --add-dir ../shared-lib            # give the agent another working directory
./cli --permission-mode plan             # start in plan mode
./cli --dangerously-skip-permissions     # no prompts; sandbox assumed
./cli --tasks                            # coordinator mode with the task list
./cli --brief                            # enable agent-to-user brief replies
./cli --worktree                         # create a git worktree for the session
./cli --config-dir /path/to/config       # use a different config home
./cli --bare                             # minimal mode: no hooks, plugins, memory, AGENTS.md
./cli --help                             # the full option list
```

Model strings are provider-qualified (`provider:modelId`); a bare model id
does not resolve. Provider names and their models live in `modelSettings.json`.

Subcommands: `web` (browser session UI; `daemon` is an alias), `mcp` (serve,
add/list/get/remove), `auth` (login/logout/status), `plugin` (install, list,
marketplace), `agents`, `task`, `doctor`, `up`, `log`, `error`, `export`, and
`completion`.

### Features

Runtime-activated subsystems:

- **Assistant** — the webui gateway hosts one assistant session per machine
  (`web start` starts it; opt out with `assistant.enabled: false`). It is
  event-driven: browser/terminal submits, scheduled cron tasks, and
  `assistant.notify` control requests wake it — there is no tick loop. It runs
  with permission checks bypassed by default (nobody is attached to answer its
  prompts; `assistant.dangerouslySkipPermissions: false` keeps it gated, prompts
  surface in the web UI). `--assistant` in the TUI joins that session; it cannot
  initialize one. `--brief` opts a normal session into brief replies.
- **Coordinator mode** — `coordinatorMode` setting, `--tasks`, or `--coordinator`.
- **Scheduled tasks** (`CronCreate`/`CronDelete`/`CronList`, `/loop`) —
  `scheduledTasksEnabled` setting, on by default.
- **Memory** — auto-memory is on by default; disable with
  `autoMemoryEnabled: false` (or `--bare`). Background consolidation is opt-in
  via `autoDreamEnabled`.

## Configuration

The config home is `~/.freecode`; pass `--config-dir <path>` to use a different
directory. It holds two JSONC files, and the split is strict:

- `freecode.json` — every general setting: permissions, hooks, `env`, feature
  toggles like `assistant.enabled`, `scheduledTasksEnabled`. Team memory sync,
  `autoMemoryEnabled`, and the `tunnel` block also live here.
- `modelSettings.json` — providers and model routing only (`providers`,
  `defaultModel`, `defaultSubagentModel`, `utilityModel`, `modelOverrides`,
  `advisorConfig`). Keys outside that set are dropped before validation, so a
  stray general key here cannot take the provider config down — and cannot
  shadow `freecode.json` either.

claude.ai OAuth tokens live in `modelSettings.json` under the provider's
`auth.oauth`. Per-project settings live in `.freecode/freecode.json` (committed,
shared) and `.freecode/freecode.local.json` (gitignored, personal); the legacy
`.claude/freecode.json` path is not read.

Precedence, lowest to highest: user → project → local → `--settings <file-or-json>` on the command line.

## Browser session UI

```bash
./cli web start --tunnel none   # loopback only
./cli web status                # URL, tunnel state, assistant session
./cli web url                   # print the public URL with a QR code
./cli web restart               # reload after a rebuild, keeping the URL
./cli web stop                  # stop the server, tunnel, and daemon
```

`web start` options: `--port <n>`, `--tunnel cloudflared|localtunnel|command|none`
(default `cloudflared`), `--tunnel-command <cmd>`, `--tunnel-host <url>`,
`--subdomain <name>`, `--password-stdin`, `--reset-password`. It also accepts
`--permission-mode`, `--allowed-tools`, `--disallowed-tools`, `--settings`, and
`--setting-sources` for the sessions it hosts.

The first run asks for a password without echo (minimum 8 characters). Anyone
holding that password can approve a command that runs on your machine — treat
it like an SSH key. The gateway lives inside the daemon, binds `127.0.0.1`,
and the tunnel is the only public path. After a rebuild, `web restart` keeps
the hostname the tunnel handed out before, so a URL already open on a phone
keeps working. A terminal session is attachable only if its process came from
a build with the webui compiled in.

By default the cloudflared tunnel is a quick tunnel: no account, a random
`*.trycloudflare.com` URL per start. To pin a hostname on your own zone, add a
`tunnel` block to `~/.freecode/freecode.json`:

```json
{
  "tunnel": {
    "provider": "cloudflare",
    "config": {
      "url": "https://code.example.com",
      "apikey": "<Cloudflare API token>",
      "accountTag": "<account id>",
      "zoneTag": "<optional; looked up from the hostname when absent>"
    }
  }
}
```

`apikey` is an API token (Bearer), not the global API key: it needs
"Cloudflare Tunnel: Edit" on the account and "DNS: Edit" on the zone (plus
"Zone: Read" if `zoneTag` is omitted). The tunnel, its DNS record and its
ingress are created or refreshed through the API on every start, and
`cloudflared tunnel run --token` serves the static URL from then on. A present
but incomplete `tunnel` block fails loudly instead of falling back to a random
URL.

## Tech stack

Bun, TypeScript, React 19 on a repository-local terminal renderer
(`react-reconciler`) with a pure-TypeScript Yoga port — no native build step.
Browser UI is React 19 and hand-written CSS over `Bun.serve`. Commander, Zod v4,
ripgrep/bfs/ugrep, MCP. Providers: Anthropic, OpenAI Responses and Chat
Completions (including Codex OAuth), Bedrock, Vertex, Foundry, Gemini, and
Antigravity (Gemini Code Assist). Provider fingerprint notes live in
[docs/fingerprints.md](docs/fingerprints.md).

## IPFS Mirror

A full copy of this repository is pinned on IPFS through Filecoin. If this repo
is taken down, the code lives on.

|             |                                                                                   |
| ----------- | --------------------------------------------------------------------------------- |
| **CID**     | `bafybeiegvef3dt24n2znnnmzcud2vxat7y7rl5ikz7y7yoglxappim54bm`                     |
| **Gateway** | https://w3s.link/ipfs/bafybeiegvef3dt24n2znnnmzcud2vxat7y7rl5ikz7y7yoglxappim54bm |

## Contributing

1. Read [AGENTS.md](AGENTS.md). It records the constraints that code alone does
   not state and that cause bugs when ignored.
2. Run `bun run typecheck` and `bun run test:unit`; run `bun run test:e2e` after
   `bun run build`, because the e2e suite runs the compiled binary.
3. Run `bun run format`.
4. Open a pull request.

## License

The original Claude Code source is the property of Anthropic. This fork exists
because the source was exposed through their npm distribution. Use at your own
discretion.
