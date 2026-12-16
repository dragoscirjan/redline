# Git cleanup rules

Read before auditing or removing Git worktrees.

- **Eligibility:** The helper requires matching Git common dir, clean `git status --porcelain=v1 --untracked-files=all`, no active merge/rebase/cherry-pick/revert/bisect, matching HEAD/branch/tip, and proven `git merge-base --is-ancestor <tip> <base>`.
- **Ignored files:** `git worktree remove` can delete ignored files even without `--force`; review `git clean -ndX` deletion warnings before confirming removal (the helper never runs `git clean -f`).
- **Safe removal:** Runs from the primary repo (or surviving canonical workspace in lane mode) using `git worktree remove` and `git branch -d`, never force flags.
- **Stale registrations:** Because `git worktree prune --expire now --verbose` is repo-wide, the helper disables automatic pruning whenever any prunable registration lies outside `<repository>--workspaces`. Lane mode never runs repo-wide pruning.
- **Exact lane mode:** Requires `--lane` to match the sibling target and proves ancestry into canonical `HEAD` and `--base`; also read [orchestration-lanes.md](orchestration-lanes.md).
