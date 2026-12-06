---
name: delete-ai-slop
description: Audit every code comment and agent-facing doc in the repo (or a given scope), delete tautological/stale/excuse text, keep trimmed decision records, and shrink the comment ratchet baseline.
when_to_use: Periodically, or before a release, to keep comment and doc noise from creeping back in. Pass a directory scope to audit a subset.
---

# delete-ai-slop

Whole-corpus audit of unstructured agent-facing text: code comments and
markdown docs. Text must earn its maintenance cost (comments) and its context
window (docs): it either prevents a mistake the code cannot show, or it goes.

## Rubric

Classify every comment and every doc claim, then act:

| Category             | Test                                                                                                                                                                                          | Action                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tautology            | Restates what the code visibly shows — narration, branch labels, JSDoc `@param`/`@returns` that mirror the signature, `{/* Menu */}` labels, doc sentences a glance at the code already tells | DELETE                                                                                                                                                                  |
| Stale                | References renamed/moved/removed code or old behavior; change-log/ticket citations ("previously", "as of PR #", `gh-123`); commented-out dead code                                            | DELETE                                                                                                                                                                  |
| Excuse               | Papers over a hack instead of fixing it ("workaround because X is broken", "TODO: refactor", "temporary fix", "not sure if this is still used")                                               | FIX the hack now; if deferral is explicitly approved, replace the comment with a `//TODO:` marker (the ratchet counts these) and append a row to `docs/excuses.md`      |
| Enforceable          | A rule prose asks a human/agent to obey that a linter, type, or test could check                                                                                                              | WRITE the check first, prove it fails without the rule, then delete the prose                                                                                           |
| Pass-through wrapper | A function whose body is only `return original(args)` — the indirection adds no behavior, validation, or used seam (the code analogue of a tautology comment)                                 | DELETE and point call sites at the original; keep only when the wrapper is a used seam (test mock target, import cycle-breaker, type narrowing) and say so in a comment |
| Decision Record      | Non-obvious constraint, invariant, external-system quirk (OS/terminal/HTTP/provider/lib), or reasoned choice the code cannot show                                                             | KEEP in place, trimmed to the bare constraint                                                                                                                           |

Repo convention: decision records stay commented IN the file that governs
them — no ADR extraction. When unsure between DELETE and KEEP, KEEP.

## Procedure

1. Inventory scope. Comments: tracked comment-bearing source files in the
   repo's own source dirs (plus the scope the user passes) — derive the file
   types and dirs from the repo layout rather than hardcoding extensions.
   Exclude generated files: headers matching `DO NOT EDIT` or `@generated`,
   and git-ignored bundles.
   Docs: `AGENTS.md`, `README.md`, package-local READMEs, and skill
   `SKILL.md` files. Record the pre-count with the counter from
   `tests/unit/commentRatchet.test.ts`.
2. Chunk the file list into ~150-file manifests in a scratch dir. Launch one
   general-purpose subagent per chunk, 5 per wave. Agent contract (put it in
   every prompt verbatim): comment-only edits, never touch code/strings/JSX,
   never add a comment, never run builds/formatter/git, unsure means keep, and
   report `FILES_AUDITED` / `COMMENTS_DELETED` / `DECISION_RECORDS_KEPT` /
   `EXCUSES` (one `path:line — hack — fix` line each).
3. Between waves run `bun run format`. After the final wave:
   - Verify edits really are comment-only: scan `git diff -U0` and flag any
     deleted line that is not a comment/blank and has no matching added line
     modulo trailing-comment strips; flag any added line not present in the
     deletions (expect false positives from block-comment rewrapping —
     triage each; agents DO occasionally delete code lines).
   - `bun run typecheck`, then `bun run test:unit`.
4. For each agent's EXCUSE: fix the hack, or — only with the user's explicit
   approval to defer — add a `//TODO: <fix>` marker at the site and append a
   row to `docs/excuses.md`. Never leave excuse prose without a marker.
5. Wrapper sweep (optional, separate commit): enumerate pass-through
   candidates —
   `rg -U 'function \w+\([^)]*\)[^{]*\{\n\s*return [\w.]+\([^)]*\)\n\s*\}' src -g '!*.test.*'`
   plus one-line arrow delegators. For each: find references; if no test
   mocks the wrapper and it adds no validation/narrowing, delete it and
   repoint call sites. This changes code, so it lands as
   `refactor: remove pass-through wrappers` with typecheck + unit suite,
   never folded into the comment-only commit.
6. Docs pass: for each kept-enforceable rule, land the check in
   `tests/unit/` (repoHygiene-style) in the same commit, then delete the
   prose. `AGENTS.md` has a byte budget pinned by `repoHygiene.test.ts` — to
   add a line there, first argue why no check can catch the failure it
   prevents, or write the check. Skill files are lazy-loaded on invocation,
   so their budget is per-use: keep descriptions terse and delete anything
   the tool schemas already say.
7. Reset the ratchet: `UPDATE_COMMENT_BASELINE=1 bun test
tests/unit/commentRatchet.test.ts`. The test pins the exact counts, so a
   shrink requires an explicit baseline update — the ratchet only tightens.
8. Commit as `chore(comments): <summary>` (plus `chore(docs): ...` for the
   prose half); report lines shed from `git diff --numstat` and the
   remaining baseline.

## Notes

- The ratchet counts FULL-LINE comments only (`//`, `/*`, `*`, `{/*` at line
  start) and pins the `//TODO:` marker count; trailing comments are audited
  but not counted.
- Multi-line block-comment trims count as rewrites in numstat, not deletions;
  report both diff-deletions and baseline-delta so the numbers reconcile.
- Subagent reports are approximate; the baseline delta is the ground truth.
