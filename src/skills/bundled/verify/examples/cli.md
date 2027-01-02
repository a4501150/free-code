# Example: verifying a CLI change with Tmux

This example shows how to verify a change to a terminal application (e.g. a
CLI binary that prints the current git branch with a custom prefix).

## Plan

- Change under test: `status --prefix=branch:` should print
  `branch: <current-branch>`.
- Entry point: `./dist/my-cli status --prefix=branch:`.
- Ready signal: none — the binary runs and exits.
- Steps:
  1. Build the binary.
  2. Run `status --prefix=branch:` in tmux.
  3. Observe stdout and exit code.
- Expected evidence: stdout contains `branch: <branch-name>` and exit code 0.

## Execution transcript

```
$ bun run build
...
$ tmux new -d -s verify 'bash -c "./dist/my-cli status --prefix=branch: > /tmp/out.txt; echo EXIT=$? >> /tmp/out.txt"'
$ sleep 0.5
$ cat /tmp/out.txt
branch: trim-tool-prompt
EXIT=0
$ tmux kill-session -t verify
```

## Report

```
Verification of: status --prefix=branch: prints the current branch

Step 1: build
  Expected: bun run build exits 0
  Observed: exit 0, produced ./dist/my-cli
  Result:   PASS

Step 2: run status command
  Expected: stdout starts with "branch: " and exit 0
  Observed: "branch: trim-tool-prompt\nEXIT=0"
  Result:   PASS

Summary: PASS (2/2 steps)
Evidence: /tmp/out.txt
```
