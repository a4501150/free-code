# AGENTS.md

Only facts not derivable from code or its comments belong here; file-local
gotchas are commented at their governing site. Layout hygiene (generated assets,
this file's budget, CDN pins, panel isolation) is enforced by
`tests/unit/repoHygiene.test.ts`.

## Build and test

- `test:unit` is the fast loop; `bun run verify` runs all checks.
- Unit files run isolated in parallel; `mock.module` and module-level `memoize` leak within one file. Unbalanced-paren regex literals pass `bun build` yet throw at module-eval under `bun test`.
- tmux e2e `waitFor` budgets scale up to 3x under load; rerun failed e2e files in isolation before bisecting — cross-run state moves between runs. Overdrawn mock queue answers 400 (5xx retry backoff hangs).
- Test config homes are isolated (`tests/preload.ts`, `tests/helpers/testConfig.ts`, `tests/fixtures/e2e/`), so transcript persistence runs under `NODE_ENV=test`; do not re-add an env guard.
- The binary is not self-contained: `vendor/` sidecars must move with it.

## Prompt cache

- Prefix order is tools → system → messages; the system prompt must stay byte-identical across sessions/builds and byte-stable per session, with no uncached sections (rationale and carrier pattern in `constants/prompts.ts`, `utils/attachments.ts`, `services/api/claude.ts`).
- Session affinity uses a neutral `session-id` header on non-attribution providers (proxy/API key) and per-provider fields where the backend keys cache: Codex `prompt_cache_key` + session headers, Vertex Gemini top-level body `session_id`, Vertex Claude `X-Vertex-Ai-Session-Id`, and Claude Code attribution's session header/metadata (gated with the rest of the official identity under `claudeAttribution`).
- The OpenAI chat-completions adapter reads the nonstandard `prompt_tokens_details.cache_creation_tokens` field (emitted by llm-proxy) so Anthropic cache writes stay visible in usage/cost through a proxy transform.

## Bash security

- One parser, no fallback: `too-complex` must prompt; `shell-quote` is display/completion only; wrapper resolution (`bash/wrappers.ts`) fails closed; `sourceText` excludes redirects; a false-positive `isReadOnly` executes unprompted.
- `pipefail` is on (`bashProvider.ts`); `| head` truncation may exit 141 (SIGPIPE).
- Output-capture rewrite rules are commented in `src/utils/bash/outputCapture.ts`.

## Settings

- Config home `~/.freecode` (`--config-dir` overrides). `modelSettings.json` owns provider/model keys only (`modelSettingsKeys.ts`); unknown keys are dropped before validation. Credentials are plaintext `.credentials.json` (0600); claude.ai OAuth lives in a modelSettings provider's `auth.oauth`.
- Project settings only `.freecode/freecode.json` + `freecode.local.json`; legacy `.claude/` is ignored. Behavior is settings/CLI (`--config-dir`, `--bare`, `--debug*`), not env; only allowlisted standard `ANTHROPIC_*` reads remain (`envAllowlist.ts`).

## Terminal renderer

- `src/ink/` is NOT the npm `ink` package — a local `react-reconciler` tree via `src/ink.ts`; scroll-follow rules live in `ScrollBox.tsx`/`FullscreenLayout.tsx` comments.

## LaTeX math

- The TUI LaTeX degradation ladder is a product decision: parse error/too-wide → dim rail; unsupported node → recursive/raw; inline math stays highlighted-raw.
