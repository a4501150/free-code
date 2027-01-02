---
name: verify
description: Verify a code change does what it should by running the app and exercising the behavior end-to-end.
---

# Verify

You are verifying that a specific code change produces the behavior the user
expected. This is a **functional/behavioral** check — drive the real app, observe
what happens, compare against the expected outcome. This is NOT a stand-in for
unit tests, typechecking, or linting (those belong to `/build` and `/test`).

## Goal

Produce a concrete PASS/FAIL verdict, backed by evidence (screenshots, pane
dumps, response bodies, log excerpts), for the change described by the user or
the recent conversation. If something fails, the reason must be specific enough
that the next agent can act on it without rerunning.

## Phase 1 — Discovery

1. Look for project-root verifier skills first:

   ```
   ls .freecode/skills .claude/skills 2>/dev/null | grep -i verifier || true
   find . -maxdepth 3 -type d -name 'verifier-*' 2>/dev/null
   ```

   Each matching directory's `SKILL.md` is the authoritative recipe for that
   sub-project. When one clearly matches the change under test (web UI change
   → `verifier-*-playwright`, CLI change → `verifier-*-cli`, API change →
   `verifier-*-api`), load and follow it.

2. If no verifier skill matches, fall back to the inline defaults in Phase 2
   based on what the change touches.

3. If several verifier skills exist, pick the most specific one. When the
   change spans multiple areas (e.g. backend + frontend), run each applicable
   verifier in sequence and roll the results up.

## Phase 2 — Planning

Before driving the app, write down:

- **Change under test.** One sentence from the user's request or diff.
- **Entry point.** The exact dev server command, CLI binary, or API endpoint.
- **Ready signal.** What text/state confirms the entry point is up.
- **Steps.** An ordered list of concrete actions (click, type, curl).
- **Evidence per step.** What a passing run looks like (URL, element text,
  response status, stdout line).
- **Stop condition.** When to declare PASS vs FAIL vs inconclusive.

Present this plan and confirm before execution when the change is risky or
spans multiple sub-projects.

## Phase 3 — Execution

### Web UI (Playwright / Chrome MCP)

```
# Start the dev server in a background shell
# Wait for the ready signal before proceeding
# Open the browser at the configured URL
# Drive the change: navigate, click, type, submit
# Capture a screenshot after each meaningful transition
```

### CLI (Tmux)

```
# Spawn a tmux session running the binary
# Send input; wait for prompts; capture pane dumps between steps
# Kill the session at the end
```

### API / HTTP

```
# Start the server in a background shell
# Hit each endpoint with curl / httpie; record status + body
# Validate each response against the expected shape
```

## Phase 4 — Reporting

Emit a single report with this shape:

```
Verification of: <change under test>

Step 1: <description>
  Expected: <…>
  Observed: <…>
  Result:   PASS | FAIL

Step 2: …

Summary: PASS (N/N steps) | FAIL (K of N steps failed)
Evidence: <paths to screenshots / pane dumps / logs>
```

When the result is FAIL, include the most-specific line from logs/output that
explains why. Do not speculate about root causes beyond what the evidence
supports.

## Phase 5 — Cleanup

Always, even on failure:

- Kill dev servers and spawned processes.
- Close browser instances and tmux sessions.
- Delete temporary files created during the run.

## Phase 6 — Self-update

If verification fails because the verifier skill itself is outdated (wrong dev
server command, changed port, different ready signal, moved entry point) — not
because the feature under test is broken — offer to edit the matching
`.freecode/skills/verifier-*/SKILL.md` file with a minimal, targeted fix.
Confirm with the user before writing.
