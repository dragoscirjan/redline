---
name: isolated-workspace
description: "Create a dedicated task branch or bookmark before repository edits. Default to the current checkout for single-agent work, or create an isolated Git, Jujutsu, colocated jj+git, or Mercurial workspace when requested or needed."
compatibility: Requires Git, Jujutsu 0.38 or newer (jj+git requires both Git and Jujutsu 0.38 or newer), or Mercurial. The isolated workspace path also requires Bun.
metadata:
  author: dragoscirjan
  version: "3.0"
  opencode/slash: "true"
---

# Task branch and working location

Every modifying task needs a dedicated **task ref** (a Git branch, a Jujutsu change and bookmark, or a Mercurial bookmark), never the default branch. Read-only work needs neither. Setup authorizes ref and workspace preparation only, never commits, pushes, merges, or cleanup.

## 1. Confirm VCS, ref, and location

Inspect repository status, existing workspaces, and project VCS rules.

- **VCS and ref:** Select `git`, `jj`, `jj+git`, or `hg` explicitly (even in colocated repos), and confirm the base revision and full task ref with any repo prefix. Ask when any input is missing.
- **New vs. continuation:** A new task always gets a new ref. Reuse an existing ref only after verifying the ref, directory, and every existing change belong to this task. Never touch unrelated changes or conflicting refs.
- **Default location:** Use the **current checkout** for single-agent work with a clean starting point.
- **Separate workspace:** Use an isolated Git worktree, Jujutsu workspace, or Mercurial shared workspace when the user asks for one, when parallel writers need separate directories, when another base is required, or when unrelated local changes must stay undisturbed in the main checkout. Remember a fresh workspace does not copy uncommitted or untracked local files.

Ask the user when location preference or ownership is unclear. Keep one canonical integration directory and one writer per working directory.

## 2. Create or verify the location

Read the matching reference before acting: [Git](references/git.md), [Jujutsu](references/jj.md), [Colocated jj+git](references/jj+git.md), or [Mercurial](references/mercurial.md). For a temporary parallel lane, also read [orchestration lanes](references/orchestration-lanes.md).

- **Current checkout:** Follow the **Current checkout** section in your VCS reference (no Bun or helper needed).
- **Separate workspace:** Run the bundled helper in plan mode (JSON by default; `--dry-run` is identical):

```sh
bun <skill-directory>/scripts/create.ts \
  --vcs git \
  --branch change/issue-42 \
  --base main
```

Pass `--vcs git`, `--vcs jj`, `--vcs jj+git`, or `--vcs hg`, and omit `--base` to use the VCS default. The helper derives `<repository>--workspaces`, resolves the base, enforces safe paths and ownership checks, and prints a plan with `action`, paths, commands, and `planId`.

Review the plan (`create` for a new task; `attach`, `repair-bookmark`, or `reuse` only for verified continuation). Stop if Bun or the chosen VCS is missing, or if the helper rejects the plan; a failed isolated setup never authorizes switching to in-place edits.

After human approval of the plan (or verified exact same-task `reuse`), re-run the exact command with `--apply --confirm --plan-id <PLAN_ID>`. The helper stops automatically if anything changed since planning.

## 3. Verify and hand off

Verify the active task ref and working-tree status in the chosen directory, then report:

- VCS, task ref, resolved base, absolute working directory, and status.
- Whether a separate workspace was created, reused, or not used.

Run all subsequent task commands from that absolute directory, redacting credentials in output. Stop setup here.
