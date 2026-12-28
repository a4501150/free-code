<h1 align="center">Free Code</h1>

<p align="center">
  <strong>A multi-provider, terminal-native coding agent with a browser UI.</strong><br>
  Claude, GPT, Gemini, Bedrock, Vertex, Foundry, and Antigravity models from one CLI.
</p>

---

## What is Free Code

Free Code is an agentic coding CLI for the terminal. It reads and edits files,
runs commands, calls MCP servers, spawns subagents, and keeps context across
sessions — from a local terminal or through the bundled browser UI.

Models come from providers configured in `~/.freecode/modelSettings.json`, so
one installation can route between Anthropic, OpenAI, Google, Bedrock, Vertex,
and other endpoints per session, subagent, or utility call.

Free Code is based on the Claude Code source snapshot that became public on
2026-03-31 and has since diverged into a multi-provider fork. Development
constraints that the code alone does not state live in [AGENTS.md](AGENTS.md).

## Requirements

- [Bun](https://bun.sh) 1.4.2 or later
- macOS or Linux (WSL on Windows)
- At least one configured provider (API key, cloud credentials, or OAuth login)

## Install

```bash
git clone https://github.com/a4501150/free-code.git
cd free-code
bun install
bun run build           # builds ./cli-dev
./cli-dev
```

Run `/login` on first start, or configure providers by hand in
`~/.freecode/modelSettings.json` (see [Configuration](#configuration)).

## Quick start

```bash
./cli                                   # interactive REPL
./cli -p "what files are in this dir?"  # one-shot, non-interactive
./cli -p --output-format json "..."     # single JSON result (also: stream-json)
./cli --model anthropic:claude-sonnet-5 # model strings are provider:modelId
./cli -c                                # continue the most recent session
./cli -r                                # pick a session to resume
./cli --add-dir ../shared-lib           # add another working directory
./cli --worktree --tmux                 # work in a new git worktree inside tmux
./cli --permission-mode plan            # start in plan mode
./cli --dangerously-skip-permissions    # no prompts; sandboxed environments only
./cli --tasks                           # coordinator mode with the task list
./cli --brief                           # enable agent-to-user messages
./cli --config-dir /path/to/config      # use a different config home
./cli --bare                            # minimal mode: no hooks, plugins, memory, AGENTS.md
./cli --help                            # full option list
```

Model strings are provider-qualified (`provider:modelId`); a bare model ID does
not resolve. Defaults and per-role routing live in `modelSettings.json`.

Subcommands: `web` (browser session UI; `daemon` is an alias), `mcp`, `auth`,
`plugin` (`plugins`), `agents`, `task`, `doctor`, `up`, `log`, `error`,
`export`, `setup-token`, and a hidden `completion`.

## Providers and auth

`auth login` signs in to a provider, `auth status` reports the active login,
and `auth logout` clears it:

```bash
./cli auth login                 # Claude subscription (claude.ai OAuth)
./cli auth login --console       # Anthropic Console API billing
./cli auth login --codex         # OpenAI / ChatGPT via Codex OAuth
./cli auth status
./cli auth logout
./cli setup-token                # long-lived Claude subscription token
```

Supported provider types:

| Type                                          | Serves                                                       |
| --------------------------------------------- | ------------------------------------------------------------ |
| `anthropic`                                   | Anthropic API, Anthropic-compatible proxies, claude.ai OAuth |
| `openai-responses`, `openai-chat-completions` | OpenAI and compatible endpoints, including Codex OAuth       |
| `bedrock-converse`                            | Anthropic models on Amazon Bedrock                           |
| `vertex`                                      | Anthropic models on Google Vertex AI                         |
| `foundry`                                     | Anthropic-compatible models on Azure AI Foundry              |
| `gemini`                                      | Google Gemini (generateContent)                              |
| `antigravity`                                 | Google Antigravity / Gemini Code Assist                      |

For `gemini`, set `auth.active` to `apiKey` and supply `auth.apiKey.keyEnv`
(environment variable name) or `auth.apiKey.key` for the Gemini Developer API
(Google AI Studio). The default `baseUrl` is `https://generativelanguage.googleapis.com/v1beta`;
for a compatible proxy, set it to the API root before `/models`. The `bearer`,
`oauth`, and `gcp` methods use Vertex AI paths instead.

Claude.ai, Codex, and Antigravity login tokens live in the provider's
`auth.oauth` block in `modelSettings.json`. Other credentials live in
`.credentials.json` (mode 0600) in the config home.

## Features

- **Multi-provider routing** — providers and routing live in
  `modelSettings.json`; switch with `--model` or `/model`, and configure
  defaults for subagents, utility calls, overrides, and the advisor model.
- **Terminal agent** — file read/edit/write, Bash (and optional PowerShell),
  PDF reading, MCP servers and resources, skills, custom agents, plan mode,
  permissions, hooks, background tasks, monitoring, and code execution.
- **Sessions** — continue, resume, fork, branch, rename, tag, rewind, summarize,
  stats/insights, and export; transcripts persist locally and `-p` supports
  `json` and `stream-json`.
- **Git worktrees** — `--worktree` (with `--tmux` for a tmux session) and the
  `EnterWorktree` / `ExitWorktree` tools.
- **Coordinator mode** — `--tasks`, `--coordinator`, or the `coordinatorMode`
  setting; coordinator sessions delegate to worker subagents and drive the task
  list.
- **Scheduled tasks** — `CronCreate` / `CronDelete` / `CronList` and `/loop`;
  on by default, disable with `scheduledTasksEnabled: false`.
- **Memory** — auto-memory is on by default (`autoMemoryEnabled: false` to
  disable; `--bare` skips it); background consolidation is opt-in with
  `autoDreamEnabled`.
- **Plugins and skills** — the `plugin` CLI manages marketplaces and installs;
  `--plugin-dir` loads session-only plugins; project and built-in skills
  resolve via `/skill-name`.
- **Extras** — `/buddy` manages the terminal companion, the status line can run
  a custom command, the editor supports vim mode, and `/mobile` prints a QR
  code for the web UI.
- **Build-time features** — `VERIFY_PLAN` is an opt-in compile-time feature
  (`--feature=VERIFY_PLAN`); worktree mode and the companion are compiled in
  unconditionally.

## Configuration

The config home is `~/.freecode` (`--config-dir <path>` overrides it). Two JSONC
files split the configuration strictly:

- **`freecode.json`** — general settings: permissions, hooks, `env`, status
  line, MCP servers, and feature toggles such as `assistant.enabled`,
  `scheduledTasksEnabled`, `coordinatorMode`, `autoMemoryEnabled`, and the
  `tunnel` block.
- **`modelSettings.json`** — providers and model routing only: `providers`,
  `defaultModel`, `defaultSubagentModel`, `utilityModel`, `modelOverrides`, and
  `advisorConfig`. Keys outside this set are dropped before validation.

Per-project settings live in `.freecode/freecode.json` (committed) and
`.freecode/freecode.local.json` (personal, gitignored). Legacy `.claude/`
configuration is not read.

Precedence, lowest to highest: user → project → local → `--settings` (a file
path or a JSON string).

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
`--subdomain <name>`, `--password-stdin`, `--reset-password`, plus
`--permission-mode`, `--allowed-tools`, `--disallowed-tools`, `--settings`, and
`--setting-sources` for the sessions it hosts.

The first run asks for a password without echo (minimum 8 characters). Anyone
with that password can approve commands on your machine — treat it like an SSH
key. The gateway lives in the daemon, binds `127.0.0.1`, and the tunnel is the
only public path. `web restart` keeps the hostname the tunnel handed out.

The gateway also hosts one long-lived assistant session per machine (the
browser's main chat). It is event-driven — browser or terminal submits,
scheduled tasks, and `assistant.notify` requests wake it — and runs with
permission checks bypassed by default because nobody is attached to answer
prompts. Opt out of the assistant with `assistant.enabled: false`, disable its
coordinator behavior with `assistant.coordinator: false`, or keep it
permission-gated with `assistant.dangerouslySkipPermissions: false`.
`--assistant` in the TUI joins that session; `--brief` opts a normal session
into brief replies.

By default `cloudflared` uses a quick tunnel: no account, a random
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
"Zone: Read" if `zoneTag` is omitted). The tunnel, DNS record, and ingress are
created or refreshed through the API on every start, and `cloudflared tunnel run
--token` serves the static URL. A present but incomplete `tunnel` block fails
loudly instead of falling back to a random URL.

## Build and test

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

`bun run build` and `bun run build:prod` are feature-equivalent; the former only
stamps a dev version and skips minification. The executable is not
self-contained: the `vendor/` sidecars (`ripgrep`, `search-tools`,
`agent-browser`, `node-pty`, `antigravity-tls`) are copied beside it and must
move with it.

Build flags:

| Flag               | Effect                                                      |
| ------------------ | ----------------------------------------------------------- |
| `--dev`            | Build `./cli-dev` with a dev stamp and without minification |
| `--react-compiler` | Pre-transform `.tsx` with `babel-plugin-react-compiler`     |
| `--feature=NAME`   | Enable an opt-in compile-time feature (unknown names fail)  |

Only `VERIFY_PLAN` is an opt-in feature at build time.

## Tech stack

Bun, TypeScript, React 19 on a repository-local terminal renderer
(`react-reconciler`) with a pure-TypeScript Yoga port — no native build step.
The browser UI is React 19 and hand-written CSS served over `Bun.serve`.
Commander, Zod v4, MCP, and vendored `ripgrep` / `bfs` / `ugrep` utilities.
Provider adapters cover Anthropic, OpenAI Responses and Chat Completions
(including Codex OAuth), Bedrock, Vertex, Foundry, Gemini, and Antigravity;
fingerprint notes live in [docs/fingerprints.md](docs/fingerprints.md).
