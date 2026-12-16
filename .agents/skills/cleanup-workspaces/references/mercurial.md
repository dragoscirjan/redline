# Mercurial (`hg`) cleanup rules

Read before auditing or removing Mercurial shared workspaces.

- **Ownership and eligibility:** Because `hg share` keeps no central registry and bookmark sharing relies on the `share` extension (`--config extensions.share=`), the helper inspects direct child directories of `<repository>--workspaces` and requires each candidate to be a non-symlink directory whose `.hg/sharedpath` resolves to the primary repository's `.hg` and whose `.hg/shared` enables `bookmarks`.
- **Base resolution:** Omit `--base` to use bookmark `@`, bookmark `main`, or the primary checkout's parent `.`. Pass a single-commit ref (bookmark, tag, commit hash, or `.`) to `--base`; do not pass a multi-commit named branch like `default` when task bookmarks share that branch.
- **Cleanliness and ancestry:** Requires an empty `hg status`, no active merge/rebase/graft/histedit/bisect/update or unresolved conflicts, an active bookmark matching working-copy parent `.` that is not active in the primary checkout or another sibling, and proven local ancestry (`id(<tip>) and ancestors(id(<base>))`).
- **Ignored files:** `hg status --ignored --no-status` output is a warning only; the helper never runs `hg purge`.
- **Safe removal:** Deletes the eligible bookmark with `hg bookmarks --delete -- <bookmark>` from the primary or surviving canonical workspace, then revalidates path identity and non-symlink state before removing the directory without force. Changesets in the shared store are preserved; never run `hg strip`, `hg purge`, or `rm -rf`.
- **Exact lane mode:** Run from the surviving canonical shared workspace and read [orchestration-lanes.md](orchestration-lanes.md).
