# Jujutsu cleanup rules

Read before auditing or removing Jujutsu workspaces (requires Jujutsu 0.38 or newer).

- **Eligibility:** Requires a conflict-free working copy whose exact commit is integrated into `--base` (or empty with every parent integrated) and an unambiguous local bookmark.
- **Snapshot refresh:** `jj status` refreshes workspace metadata during audit; if that changes the audited commit, the helper skips the workspace so you can re-audit.
- **Stale registrations:** Treated as stale only when `jj workspace root --name` resolves a missing path; unresolvable roots are skipped as inaccessible. Forgetting a stale registration keeps its commit and bookmark unless independently eligible. Lane mode rejects stale targets.
- **Safe removal:** Runs `jj workspace forget`, `jj bookmark forget` (when eligible), and non-force removal of the verified original directory after revalidating path identity and non-symlink state. Commits are preserved; never run `jj abandon` or `jj bookmark delete`.
- **Exact lane mode:** Run from the surviving canonical workspace and read [orchestration-lanes.md](orchestration-lanes.md).
