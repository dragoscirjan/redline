---
name: cleanup-workspaces
description: "Audit integrated Git, Jujutsu, colocated jj+git, or Mercurial workspaces, stale registrations, or authorized temporary lanes; apply only an approved exact cleanup plan."
requires: ["isolated-workspace"]
compatibility: Requires Bun and Git with worktree support, Jujutsu 0.38 or newer with workspace support (jj+git requires both Git and Jujutsu 0.38 or newer), or Mercurial with the share extension.
metadata:
  author: dragoscirjan
  version: "2.0"
  opencode/slash: "true"
---

# Cleanup workspaces

Audit isolated workspaces with the bundled helper. Invoking this skill authorizes **audit only**, never removal.

- **Ordinary cleanup:** Requires the owner's explicit approval of the exact plan.
- **Temporary lane exception:** For one current-task lane created under approved orchestration, the initial lane authorization allows the parent to confirm that exact lane's cleanup plan within the task's scope.

## 1. Prepare the audit

Pass `--vcs git`, `--vcs jj`, `--vcs jj+git`, or `--vcs hg` explicitly (even in colocated repos). Pass `--base <ref>` whenever the intended base is known; otherwise the helper falls back to Git's `origin/HEAD` or the primary checkout's current branch, Jujutsu's `trunk()`, or Mercurial's `@`, `main`, or primary `.`. Stop if Bun or the chosen VCS is missing.

- Run ordinary cleanup from the primary or another surviving checkout.
- Run lane cleanup from its surviving canonical workspace with `--lane <workspace-name> --base <canonical-ref>`.
- Read the matching reference before running: [Git](references/git.md), [Jujutsu](references/jj.md), [Colocated jj+git](references/jj+git.md), [Mercurial](references/mercurial.md), or [lane cleanup](references/orchestration-lanes.md).

## 2. Run the audit and inspect the plan

```sh
bun <skill-directory>/scripts/cleanup.ts --vcs git --base main
```

Default output is a JSON plan (`--dry-run` is identical; add `--format text` for concise output). The helper uses local ancestry only (no fetch, pull, rebase, squash inference, or remote APIs) and automatically protects the primary checkout, current directory, dirty/locked/conflicted/out-of-root workspaces, and any tip without proven local ancestry into `--base`. **Unproven integration means skip.**

Inspect the full plan: candidates, skipped targets and reasons, ignored-file warnings, stale registrations, removal commands, limits, and `planId`.

## 3. Confirm and apply

Present the full plan and obtain exact confirmation (owner for ordinary cleanup; parent for an authorized current-task lane). Then repeat the exact command with `--apply --confirm --plan-id <PLAN_ID>`:

```sh
bun <skill-directory>/scripts/cleanup.ts --vcs git --base main --apply --confirm --plan-id PLAN_ID
```

The helper re-audits before every removal and skips or aborts any candidate whose state changed.

**Never bypass the helper or retry with destructive commands:** do not run `git worktree remove --force`, `git branch -D`, `git clean -f`, `jj abandon`, `jj bookmark delete`, `hg strip`, `hg purge`, `hg update --clean`, or `rm -rf`.

## 4. Report actual results

Report removed workspaces and stale registrations, deleted Git or Mercurial refs or forgotten Jujutsu bookmarks, retained items, skipped targets with reasons, failures, and limits. Treat a nonzero exit as partial failure, never success. Cleanup grants no merge or release authority.
