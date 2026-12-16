# Colocated Jujutsu and Git (`jj+git`) workspace setup

Read before creating or verifying a task ref in a colocated Jujutsu and Git repository.

## Colocation pre-check

Before running any Jujutsu commands or the helper, verify colocation on the primary (`default`) checkout and confirm Git has no active merge, rebase, cherry-pick, revert, bisect, or staged/unmerged index entries:

```sh
jj --ignore-working-copy git colocation status
git status --short
```

If Git has an active operation or staged entries, stop and resolve them with Git first. Do not mix Git worktree and Jujutsu workspace writes.

## Current checkout and separate workspace

Once colocation and Git state are clean:

- **Current checkout:** Follow [Jujutsu workspace setup](jj.md); Jujutsu exports the task bookmark to Git automatically.
- **Separate workspace:** Run the helper with `--vcs jj+git` (omitting `--base` defaults to `trunk()`). The helper enforces the colocation and Git-state checks above, creates the Jujutsu workspace and bookmark, and runs `jj git export` in the primary checkout so Git sees the ref immediately.
