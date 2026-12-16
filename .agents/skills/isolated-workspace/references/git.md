# Git workspace setup

Read before creating or verifying a Git task branch.

## Current checkout (no Bun required)

For a new task, require a clean tree and a new branch name. For continuation, verify the current branch and every local change belong to this task, then skip creation. Never stash, reset, clean, rename, or overwrite unrelated work.

Inspect status, current branch, and base:

```sh
TASK_REF='change/issue-42'
BASE='main'
git status --short
git branch --show-current
git check-ref-format --branch "$TASK_REF"
git rev-parse --verify "$BASE^{commit}"
git branch --list "$TASK_REF"
```

Create and verify the branch:

```sh
git switch --create "$TASK_REF" "$BASE"
git branch --show-current
git status --short
```

Stop before edits if the switch fails or the current branch does not match `$TASK_REF`. Never force-create over an existing branch.

## Separate worktree

Run the helper with `--vcs git`. Omit `--base` to default to `origin/HEAD` or the current branch. The helper creates a new worktree (`create`) or attaches an unattached existing branch (`attach`), rejecting branches already checked out elsewhere.
