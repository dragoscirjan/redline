# Mercurial (`hg`) workspace setup

Read before creating or verifying a Mercurial task bookmark. Prefer movable bookmarks; use named branches only when explicit project policy requires them.

## Current checkout (no Bun required)

For a new task, require a clean working copy, no active merge or unresolved conflicts, a single-commit base, and a new bookmark name. For continuation, verify the task bookmark is active (`*`) and every local change belongs to this task, then skip creation.

Inspect status, conflicts, parents, and bookmarks:

```sh
TASK_REF='change/issue-42'
BASE='@'
hg status
hg resolve --list
hg parents
hg bookmarks
```

Update to `$BASE` and create the active task bookmark:

```sh
hg update --rev "$BASE"
hg bookmarks -- "$TASK_REF"
hg bookmarks
hg status
```

Require `$TASK_REF` to be the active bookmark (`*`) with a clean working copy before starting edits. Never pass `--clean` or `--force`.

## Separate shared workspace

Run the helper with `--vcs hg`. Omit `--base` to default to bookmark `@`, bookmark `main`, or the primary checkout's parent `.`; pass a single-commit ref (bookmark, tag, commit hash, or `.`) to `--base`. The helper creates a bookmark-sharing `hg share` sibling workspace (`--config extensions.share=`) and rejects bookmarks already active in another checkout. Enable `[extensions] share =` in your Mercurial configuration if you also run manual `hg` bookmark commands across shared workspaces.
