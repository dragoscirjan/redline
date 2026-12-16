# Colocated Jujutsu and Git (`jj+git`) cleanup rules

Read before auditing or removing workspaces in a colocated Jujutsu and Git repository.

- **Colocation pre-check:** The helper verifies `jj --ignore-working-copy git colocation status` on the primary (`default`) checkout, confirms Git's top-level root matches it, and stops if Git has an active merge, rebase, cherry-pick, revert, bisect, or staged/unmerged index entries.
- **Single write model:** Once colocation and Git state are verified clean, all eligibility checks, workspace forgetting, bookmark forgetting, and lane rules follow [Jujutsu cleanup rules](jj.md). Jujutsu syncs bookmark changes with Git automatically.
- **Never interleave:** Do not mix `git worktree` and `jj workspace` removal commands against the same workspace.
