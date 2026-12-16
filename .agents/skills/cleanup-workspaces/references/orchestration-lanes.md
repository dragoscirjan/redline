# Clean one orchestration lane

Read before planning cleanup with `--lane`. Applies only to one temporary lane created for the current task under approved orchestration.

## Command

Run from the surviving non-primary canonical workspace, passing the sibling lane's workspace basename to `--lane` and the canonical ref to `--base`:

```sh
bun <skill-directory>/scripts/cleanup.ts \
  --vcs git \
  --lane issue-44--lane-worker-a \
  --base change/issue-44
```

Use `--vcs jj`, `--vcs jj+git`, or `--vcs hg` for Jujutsu, colocated Jujutsu+Git, or Mercurial. Canonical refs must not contain `--lane-`.

## Scope and confirmation

- Lane mode checks only that exact sibling target (`${CANONICAL_REF}--lane-${LANE_KEY}`) against the canonical workspace's exact tip, disabling unrelated scanning, stale pruning, and global cleanup.
- The helper rejects canonical-as-target, sibling-as-fake-canonical, nested lanes, and any dirty, locked, conflicted, stale, or unintegrated target.
- The task's original lane authorization allows the parent to confirm this exact lane's `planId` only; it does not cover ordinary cleanup or other tasks.
- Repeat the exact `--lane` and `--base` flags with `--apply --confirm --plan-id <PLAN_ID>`. Stop and keep the target on any changed or rejected state.
