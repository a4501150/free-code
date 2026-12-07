# AGENTS.md

Guidance for AI coding agents working in this repository.
Repo layout itself (symlinked CLAUDE.md, git-ignored generated assets, the
size budget of this file, CDN version locksteps, panels isolation) is
enforced by `tests/unit/repoHygiene.test.ts` — not restated here.

Only facts that cause an error or a silent bug when missed belong here.
Everything else must be inferable from the code; file-local gotchas are
commented IN the file that governs them.

## Build and test

- e2e drives the COMPILED binary (`./cli-dev` from `build` — a `build:prod`-only build silently tests the previous code); each test gets `env -i` + temp HOME and asserts via the mock provider's request log. Overdrawn mock queue answers 400 (5xx retry backoff hangs). Agent-loop end is implicit on a deliberate text-only final turn (`implicitEndIsDeliberate`, agentPark.ts) — a text-less end gets one truncated-turn nudge then `stopped: ended_without_final_message`; FinishRun over running owned tasks is gated, so provision two when a fixture abandons tasks.
- tmux e2e `waitFor` budgets scale with machine load (up to 3x, `loadScaledTimeoutMs`). Rerun failed e2e files in isolation before bisecting — cross-run session-registry holders and paint races move between runs.
- Unit tests share one process: `mock.module` and module-level `memoize` leak across files.
- A regex literal with unbalanced parens passes `bun build` yet throws "Invalid regular expression" only at module-eval under `bun test` / runtime import.
- The binary is not self-contained: `vendor/` sidecars must move with it. System `rg` wins unless `USE_BUILTIN_RIPGREP=1`; `vendor/agent-browser/` registers at lowest precedence.

## Prompt cache

- Prefix order: tools, system, messages. The system prompt must stay byte-identical across sessions and byte-stable per session — no uncached sections. Session facts ride `user_context_snapshot`/`user_context_delta`; dynamic content rides its attachment type (`deferred_tools_delta`, `mcp_instructions_delta`, `mcp_tools_delta`, `session_guidance`), never the prompt.
- Dynamic carriers use the stateless-scan pattern: diff against announcements found in the transcript; "no prior announcement" must mean a FULL announce (session start, post-compaction re-arm, subagent turn-0), never silence. No `domain` covers every domain: replay once, never re-baseline.
- The prefix must be byte-stable across builds too (tool descriptions embed the tool list). Catalog declarations-file paths ride the delta announcements, not the prompt.
- The Write tool description is the only place telling the model which Bash channels record sightings (Write accepts any sighting of current bytes; Edit has no seen-ledger gate) — keep it in sync with the allowlist in `src/utils/fileSightings.ts`.
- Attachments re-run per tool-loop iteration: a stable predicate duplicates on every tool call; once-per-window guards must inspect the transcript (compaction re-arms them); count human turns or `message.id`s, never `AssistantMessage` objects.
- Wire features are adapter-owned: core sends provider-neutral `RequestFeatureIntent`; Anthropic-family adapters derive beta headers and sticky latches (`anthropicFeatures.ts`). Cache-break attribution uses the adapter's descriptor, never core-side fields.

## Silent-failure constraints

- One attachment envelope: every model-facing attachment row rides `<system-reminder type="<attachment kind>">` (task notifications: `type="task_notification"`), stamped by `normalizeAttachmentForAPI`. A producer that self-wraps any other envelope, or materializes its bytes outside that function (`insertUserContextFromSnapshot`), silently loses its UI row without a display special-case in `getAttachmentSystemReminderBodies`.
- Tool results are validated against `outputSchema` before rendering; a schema narrower than what `call()` returns silently removes the row — MCP output schemas must admit content arrays as well as strings.
- Reasoning continuation is a per-`ProviderType` predicate table — a missing type loses all reasoning silently. Provider type does not imply auth method: Anthropic-only metadata and signing stay behind the Anthropic-type gate.
- Reasoning replay is scoped per provider ENTRY, not per type or credential; cross-model replay within an entry is valid. `stripForeignReasoningBlocks` drops cross-entry reasoning via the wrapper `modelId` tag (stamped at stream-in in `claude.ts`); pre-tag transcripts fall back to the envelope wire `model` string by string equality — never resolved through the registry.
- Model strings are provider-qualified `provider:modelId` everywhere; nothing bare ever resolves (no fallback, no fallthrough). Settings refs validate at registry construction; user input fails fast in `parseUserSpecifiedModel`; `getProviderForModel` returns null for bare/undeclared ids. Backend-echoed envelope `model` strings are DATA — string equality only; prompt-cache attribution reads the qualified `modelId` tag.
- A `stream_event` leaving `claude.ts` carries domain types (extended thinking is `reasoning`) — use `src/types/domainGuards.ts`; raw `content_block` comparisons typecheck and silently never match.
- Sessions are shared and live-holder checks fail open deliberately (`src/utils/concurrentSessions.ts`). SendMessage `session:<id>` needs that registry entry plus the target's wire surface; with no descriptor in `~/.freecode/attach/` there is nothing to reach ⇒ "not addressable".
- A backgrounded agent's `output_file` is its full JSONL transcript — never Read it; completion notifications are the only retrieval channel. Background SHELL output files are plain text, safe to Read.
- The drill-down Escape tool-interrupt abort reason is agentId-addressed (`tool-interrupt:<agentId>`, agentPark.ts) — a bare reason string gets adopted by every sync child sharing the parent's controller.
- Incremental sidechain writes take `startingParentUuid` from what actually persisted — a hint at an unpersisted message truncates the chain and blanks the drill-down.
- QueryEngine's slash-command `setMessages` must splice in place (the print loop, attach runtime and next `ask()` hold the array by reference); any new compaction entry path prunes `mutableMessages` in place the same way.
- Every hook path re-checks workspace trust; disabling all hooks gates settings-, plugin- and session-derived hooks separately.
- Task lists rebuild from the raw JSONL on resume (`taskListRebuild.ts`): never seed an override/tasks-mode list; skip when the target list already has files on disk (disk wins).
- RunCode evaluates model-authored TS with `Bun.Transpiler` `transformSync` + `AsyncFunction` — no disk-path `import()` in the compiled binary (`transpile`/`transpileAsync` don't exist in our Bun version). Catalog `.ts` files are docs only; the loader builds runtime namespaces from the live pool with `catalogExportName` (writer) — drift between docs and loader identifier rules fails script imports with confusing "no export" errors. RunCode's `outputSchema` and the bridge's segment builder are a lockstep pair — a narrower schema silently drops segments.
- Tool-catalog state files are harness-owned, never named in prompts; project-scope servers render under `<config-home>/tool-catalog/projects/<key>/`, everything else stays in `<config-home>/tool-catalog/`. Dirs are shared across sessions: writes are additive (manifest = union; reap only via 30-day age GC). `mcp_tools_delta` announces intersect the live pool — a file that exists but isn't connected can't dispatch.

## Sessions and the wire

- Session-scoped state (costs, cwd trio, model override, request broker, command queue, transcript storage handle) resolves through the active scope (`runInSessionScope`/`newSessionState`, `src/bootstrap/state.ts`). Work outside a scope reads and writes the ROOT scope: harmless in one-session processes, silent cross-session pollution in sessiond. Subagents share the parent's scope on purpose — do not scope-split them.
- The hosted viewer's local-UX boundary: a slash command's DISPLAY half either crosses the wire as data (`commandInput` rows and `system`/`local_command` output rows render through the classic components in `screens/attached/`) or stays in-process (local-jsx dialogs hand their JSX to the viewer via `session/localDialogs.ts`; the statusline writes the shared store's `statusLineText`). Both are hosting-terminal only — a remote attach shows neither. A new local-jsx dialog command needs no wiring; a new wire text format needs a viewer branch or it renders as a bare `──` row.

## Hosted-TUI default — planned flip, don't build on it yet

The hosted terminal default (`launchHosted` behind `hostedTui` in `src/main.tsx`) is dogfooded, not settled. The plan: the bridged classic REPL (classic `REPL` + `useReplAttachBridge` on the process surface) becomes the interactive default; `AttachedSession` serves non-host clients. On flip: `hostedTui` becomes opt-in (`--classic` inverts), the flag demotions stay on the opt-in path, the picker's `startProcessAttachHost` becomes hosted-only, and `tmux-helpers.ts` injects the new flag for `E2E_MODE=hosted`. Default e2e coverage is unchanged; viewer parity rides `test:e2e:hosted` / `hosted-tui.test.ts`.

## Bash security

- One parser, no fallback: `too-complex` must prompt. `shell-quote` is display/completion only; wrapper resolution (`bash/wrappers.ts`) fails closed. `sourceText` excludes redirects — checking it alone misses `> /tmp/evil`. A false-positive `isReadOnly` executes unprompted.
- `pipefail` is on (`bashProvider.ts`), so `verify | tail` can't return 0 over a failed verify; `| head`-style truncation can surface exit 141 (SIGPIPE) — expected, not a failure.
- Output capture rewrites fd1 redirects into `| tee` stages and strips strict trailing `| tail`/`| head`/`| grep` windows before exec (executing them truncates the captured stream). Every rule is commented in `bash/outputCapture.ts` — read it before touching the rewrite.

## Settings

- Provider keys ONLY in `~/.freecode/modelSettings.json` (key set: `modelSettingsKeys.ts`; unknown keys dropped pre-validation). Everything else in `freecode.json`. Config home `~/.freecode` (`FREECODE_CONFIG_DIR`, fallback `CLAUDE_CONFIG_DIR`).
- Credentials are plaintext-only in `<config home>/.credentials.json` (0600) on every platform — never a keychain/keyring runtime path; the macOS keychain is a copy-once import source (`keychainMigration.ts`) whose entries belong to the official CLI.
- Project settings load only from `<cwd>/.freecode/freecode.json` (legacy `.claude/` path is read too, see `projectConfigPaths.ts`); local overrides from `freecode.local.json`.
- Behavior is configured through settings files, not env: env reads in `src/` and `scripts/` are allowlisted in `envAllowlist.ts`.

## Terminal renderer

- `src/ink/` is NOT the npm `ink` package — a local `react-reconciler` tree via `src/ink.ts`. Scroll-follow rules are commented in `ScrollBox.tsx` and `FullscreenLayout.tsx`.

## Assistant-mode persistence

- Assistant mode `/clear` truncates the transcript JSONL IN PLACE and keeps the session id (the gateway resume pointer references it); normal sessions regenerate the id.
- The resume pointer is rewritten opportunistically (session_changed events, `/api/sessions`, assistantStatus re-reads, gateway shutdown). Gateway restart strictly between `/clear` and the first post-clear message → fresh chat with a NEW id, truncated file orphaned (accepted).

## WebUI client

- The client bundle stays small: heavy renderers (mermaid, KaTeX, xterm) lazy-load from a pinned jsdelivr URL via `import()` of a `string`-typed variable (literal specifiers get inlined and `source="bundled"` blocks them; the loader-shell must stay inside `dist/` or sibling chunks 404). CSP already allows that origin; `style-src` `'unsafe-inline'` exists solely for mermaid's SVG `<style>`.
- `tests/unit/` has no React/browser environment: client UI code is tested from `tests/e2e/` with the real gateway (`/events` emits bare `id:`+`data:` SSE frames — no `event:` line; reconnect replays from `Last-Event-ID`).

## LaTeX math

- Gateway CSP allowlists cdn.jsdelivr.net (script/style/font-src) for CDN-loaded client libs — a new one needs a `sessiond/serve.ts` CSP bump plus its test.
- Same-name marked extension renderers CHAIN (later-registered runs first, falls through on false) — `markedMath.ts` relies on this to override the `<code>` fallback.
- The webui client keeps a PRIVATE Marked instance: bun tests share the module registry and the global marked carries the TUI renderer registrations.
- The TUI degradation ladder is a product decision: parse error/too-wide → dim rail; unsupported node → recursive/raw; inline math stays highlighted-raw.
