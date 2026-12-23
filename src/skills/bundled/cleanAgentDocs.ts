import { registerBundledSkill } from '../bundledSkills.js'

const CLEAN_AGENT_DOCS_PROMPT = `# Clean Agent Docs

Audit this repository's agent-facing docs (\`AGENTS.md\`, repo skills/rules, and referenced docs) so only non-inferable constraints, real invariants, and concrete verification commands occupy every session's context window.

**Plan-first rule**: Do NOT modify any file until you have presented the audit plan and the user explicitly approves.

## Phase 1: Inventory

Inspect the repository before forming conclusions:
1. Locate root and nested \`AGENTS.md\` files. Measure line count, byte size, and approximate tokens (\`chars / 4\`).
2. Locate repo-local skills and assistant rules (\`.freecode/\`, \`.agents/\`, \`.cursor/\`, \`.github/copilot-instructions.md\`) plus any docs referenced from \`AGENTS.md\`.
3. Inspect enforcement already in place: git hooks (\`.githooks/\`, \`.husky/\`), CI workflows (\`.github/workflows/\`), linters/formatters, and hygiene/architecture/unit tests.

## Phase 2: Classify Findings (cite \`file:line\`)

Rank trim and move candidates by token and constraint impact across five categories:
1. **Over-constraining or out-of-layer rules**: Broad formatting, coding-style, or generic frontend-taste lectures; generic working-style or persona instructions (how to handle pushback, obstacles, or progress updates belong in the harness system prompt, not repo \`AGENTS.md\`); confirmation or "stop and ask" rules on tasks that have automated tests.
2. **Code-discoverable dumps & drifting facts**: Inner file-by-file listings, exhaustive component/asset catalogs, hardcoded mutable counts (file counts, page counts, sizes, line numbers), and behavior already defined or explained in code and its own comments. Anything derivable from code is deleted, not summarized — restating behavior the code already defines only makes \`AGENTS.md\` stale. Keep only non-derivable traps, security boundaries, and product decisions. Cross-check stated facts and counts against actual code/disk to catch real drift across \`AGENTS.md\` and referenced \`docs/\`.
3. **Already-enforced or test-replaceable prose**: Detailed specs already guarded by linters, pre-commit hooks, CI, or unit tests (collapse to a concise invariant plus a pointer to the test); prose rules that can be replaced by a small unit/hygiene test instead of costing tokens every turn.
4. **Duplication & misplaced runbooks**: Rules repeated across sections or copied from \`docs/\`, \`Makefile\`, or \`README.md\`; rare or optional runbooks loaded on every turn that belong in \`docs/\` behind a one-line pointer.
5. **Missing or vague verification**: Important build or test surfaces with no copy-pasteable verification command or clear "done" check.

## Phase 3: Lock What Must Stay Untouched

List these in a separate section and **do not trim or weaken them**:
- **Security & permission boundaries**: Auth/RBAC gates, secret handling, deploy gates, destructive-op guards, production DB or migration restrictions.
- **Hard architectural & data-integrity invariants**: Concurrency/transaction boundaries, platform isolation, schema/wire SSOT, silent-failure gotchas, and intentional product or visual overrides that contradict code/asset defaults. When the governing code or its own comment already states the invariant, keep only a pointer instead of restating it.

## Phase 4: Present the Plan and Wait

Report in this structure, then stop for user approval:
1. **Size summary**: Current vs projected bytes and approximate tokens per file (and % reduction).
2. **Trim & move plan**: Ranked findings with \`file:line\`, why each item can be cut, moved to \`docs/\`, or turned into a hygiene test, and the smallest proposed diff.
3. **Kept untouched**: Explicit list of security, permission, and architectural invariants preserved as-is.
4. **Doc drift & optional follow-ups**: Stale counts/links in referenced \`docs/\` and any hygiene tests worth adding.

Only after the user approves: apply the agreed edits and report exact before/after byte counts and \`git status\`.
`

export function registerCleanAgentDocsSkill(): void {
  registerBundledSkill({
    name: 'clean-agent-docs',
    description:
      'Audit and trim AGENTS.md, repo skills, rules, and referenced docs for bloat, drift, and weak verification.',
    whenToUse:
      'When the user asks to audit, trim, tighten, or clean up AGENTS.md, repo skills, or agent docs.',
    argumentHint: '[optional path or focus]',
    userInvocable: true,
    async getPromptForCommand(args) {
      let prompt = CLEAN_AGENT_DOCS_PROMPT
      if (args) {
        prompt += `\n## Additional Focus\n\n${args}\n`
      }
      return [{ type: 'text', text: prompt }]
    },
  })
}
