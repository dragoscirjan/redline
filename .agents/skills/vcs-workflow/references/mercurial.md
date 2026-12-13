# Mercurial

Use Mercurial changesets and bookmarks, not translated Git commands. Resolve `TASK_REF` and destination `DEST` from task context; verify installed commands, version-dependent flags, and enabled extensions.

## Inspect the task and working copy

```sh
hg summary
hg status
hg parents
hg bookmarks
hg branch
hg diff --stat
hg diff
hg resolve --list
```

Require the established task bookmark and intended parent changeset. Resolve unfinished merges and unresolved files before ordinary commits; preserve unrelated changes.

Prefer movable bookmarks for task refs; named branches become permanent changeset metadata. Per-issue named branches require explicit project policy. Verify the intended bookmark is active. Unlike Jujutsu's, active bookmarks normally advance on commit.

Mercurial has no Git-style index; plain commits can include all tracked modifications. Inspect selected files' tracked, added, removed, or missing states. Add or remove only explicit task-owned paths; broad discovery can collect unrelated files.

## Commit the intended changes

Review the selected changes before adapting this illustrative example:

```sh
hg diff -- path/to/file
hg commit --message "fix(parser): reject empty input" -- path/to/file
hg log --rev . --template '{node|short} {desc|firstline}\n'
hg status
hg bookmarks
```

Use Conventional Commit messages for every authored changeset. Merge commits may require the entire merge; verify both parents and the full result instead of forcing partial file selection.

Honor configured identity and signing.

## Respect phases and shared history

Inspect phases before amending, rebasing, or other rewrites:

```sh
hg log --rev . --template '{node|short} {phase}\n'
```

Keep public changesets immutable. Draft may be shared through non-publishing servers. Secret phase prevents ordinary exchange but provides no encryption or credential-protection boundary.

Compensate published mistakes with reviewed changesets. Backouts may commit automatically; use `hg backout --no-commit` with the exact approved revision, then inspect the inverse change and author a Conventional Commit message. Backout cannot repair an unwanted merge. `hg revert` changes working-copy files, unlike Git's history-preserving `git revert`.

Rebase, amend, and other history editing require version and extension support. Missing support blocks the operation. Do not enable extensions, force public changesets to draft, strip history, or use clean updates to bypass safety.

## Synchronize and publish a bookmark

For authorized synchronization, pull from the intended destination and inspect incoming history. Decide working-copy updates separately. Inspect divergent bookmarks before merging or other project-approved integration.

For authorized publication, inspect outgoing ancestry from the task bookmark and push only that bookmark:

```sh
hg outgoing --rev "$TASK_REF" "$DEST"
hg push --bookmark "$TASK_REF" "$DEST"
```

Both commands contact the destination. No outgoing changes normally yields status 1; distinguish errors. Verify destination, bookmark, complete outgoing ancestry, and phase effects against the intended update.

Investigate unexpected new heads; force and new-branch flags are not routine retries. After publication, verify remote results, local bookmark, and phase.

## Sources

- [Bookmarks and active-bookmark behavior](https://www.mercurial-scm.org/help/commands/bookmarks.html).
- [Permanent named branches](https://www.mercurial-scm.org/help/commands/branch.html).
- [Phases and publishing servers](https://www.mercurial-scm.org/help/topics/phases.html).
- [Commit selection](https://www.mercurial-scm.org/help/commands/commit.html).
- [Backout behavior and commit control](https://www.mercurial-scm.org/help/commands/backout.html).
- [Push scope and safety](https://www.mercurial-scm.org/help/commands/push.html).
- [Outgoing status codes](https://www.mercurial-scm.org/help/commands/outgoing.html).
