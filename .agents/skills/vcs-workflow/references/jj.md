# Jujutsu

Use for Git-backed Jujutsu, directly in non-colocated workspaces. Colocation also requires [Jujutsu with Git](jj+git.md). Hidden Git storage remains Git-backed. Jujutsu does not execute Git hooks.

Examples use current commands; check other versions' installed help. Resolve `TASK_REF` and `REMOTE` from agreed task context.

## Inspect without confusing snapshots with finalized changes

Most Jujutsu commands snapshot changes into the working-copy commit. Inspect files, ignores, and tracking scope before snapshots.

```sh
jj --ignore-working-copy status
jj --ignore-working-copy git colocation status
```

These commands inspect recorded state, not unsnapshotted files' safety or freshness. Once snapshotting scope is understood:

```sh
jj status
jj diff --summary
jj diff
jj bookmark list
```

Require the established task change and bookmark. Use full revision IDs if short identifiers are ambiguous. Change IDs may survive rewrites while commit IDs change; identify which the operation requires.

Jujutsu has no Git-style staging area. Bookmarks are not active Git branches and do not automatically follow every child; inspect their targets.

## Finalize only task-owned changes

Split or select multiple logical changes before finalization. Inspect resulting revisions and remaining working-copy content. Commit or description commands do not authorize including every automatically tracked file.

When `@` contains exactly the intended change, an illustrative finalization is:

```sh
jj describe @ --message "fix(parser): reject empty input"
jj new
jj bookmark set "$TASK_REF" --revision @-
jj log --revisions "$TASK_REF" --no-graph
jj status
```

`jj new` creates an empty working child, making `@-` the finalized parent. If state differs, use an explicitly verified revision. Investigate refused bookmark movement; do not retry with a backwards-movement override.

Require a Conventional Commit description per finalized change; exempt empty working changes and intermediate snapshots. Inspect all unpublished ancestors for missing or inaccurate descriptions, conflicts, and unintended files.

## Synchronize and publish a bookmark

For authorized synchronization, fetch the named remote and inspect incoming history and local/remote bookmark positions:

```sh
jj git fetch --remote "$REMOTE"
jj bookmark list
jj log
```

Resolve bookmark conflicts and understand divergence before integration. Rebases can rewrite descendants and move bookmarks; protect immutable and shared revisions.

For authorized publication, preview and push only the reviewed bookmark:

```sh
jj git push --remote "$REMOTE" --bookmark "$TASK_REF" --dry-run
jj git push --remote "$REMOTE" --bookmark "$TASK_REF"
```

Both commands may contact the remote. Inspect the outgoing reachable range. Preserve remote-state, description, conflict, identity, and immutability safeguards. Reconcile rejection rather than overriding these safeguards; after success, verify the published revision and remote bookmark.

## Recover with an identified operation

Use `jj op log` to identify operations and affected refs. Distinguish operation, change, and commit IDs. Before `jj undo`, targeted reversal, or restoration, inspect the exact affected view and later work.

Operation logs cover recorded local state, not remote-push recall or arbitrary unrecorded-file recovery. Preserve current evidence and unrelated changes before recovery.

## Sources

- [Working-copy snapshots and ignored files](https://docs.jj-vcs.dev/latest/working-copy/).
- [Bookmarks and push safety checks](https://docs.jj-vcs.dev/latest/bookmarks/).
- [Git compatibility and hooks](https://docs.jj-vcs.dev/latest/git-compatibility/).
- [Operation-log recovery](https://docs.jj-vcs.dev/latest/operation-log/).
- [Installed command reference](https://docs.jj-vcs.dev/latest/cli/).
