# Jujutsu workspace setup

Read before creating or verifying a Jujutsu change and bookmark (requires Jujutsu 0.38 or newer).

## Current checkout (no Bun required)

For a new task, require a clean working copy, a single-revision base, and a new bookmark name. For continuation, verify the task bookmark targets `@` and every local change belongs to this task, then skip creation. Never overwrite unrelated work.

Inspect working copy, base, and bookmark:

```sh
TASK_REF='change/issue-42'
BASE='trunk()'
jj status
jj diff --summary
jj log --revisions "$BASE" --no-graph
jj bookmark list "$TASK_REF"
```

Create and verify the change and bookmark:

```sh
jj new "$BASE" --message "$TASK_REF"
jj bookmark create "$TASK_REF" --revision @
jj log --revisions @ --no-graph
jj bookmark list "$TASK_REF"
jj status
```

If bookmark creation fails after `jj new`, stop and report the partial setup while preserving the new change and existing bookmarks.

## Separate workspace

Run the helper with `--vcs jj`. Omit `--base` to default to `trunk()`. The helper creates a named sibling workspace, describes its change with `--branch`, and creates the matching bookmark (`repair-bookmark` restores a missing bookmark only when the workspace description matches exactly).
