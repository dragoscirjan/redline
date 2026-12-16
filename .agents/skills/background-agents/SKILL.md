---
name: background-agents
description: "Delegate bounded background work to fresh-context workers with parent-owned decisions, single-writer isolation, and recoverable task state."
disable-model-invocation: false
compatibility: Requires asynchronous child execution, completion delivery, correlated parent-worker controls, confirmed stopping, durable task storage, and parent-controlled recovery.
metadata:
  author: dragoscirjan
  version: "1.0.0"
  opencode/slash: "true"
---

# Background agents

Delegate substantial, bounded execution to fresh-context **workers** when authorized. Keep related work together; parallelism is optional.

## Division of responsibility

- **Parent owns:** user conversation, coordination, decisions, worker launches, workspace and VCS operations, integration, and final acceptance.
- **Worker owns:** bounded execution inside its assigned paths, read-only status/diff inspection, and returning uncommitted changes with evidence.
- **Hard limits:** No nested delegation, no direct user questions from workers, and no silent retries, fallbacks, model swaps, or scope expansion. On any failure, missing capability, or uncertainty, pause affected work, preserve partial effects, and return to the parent for a decision.

## 1. Verify harness controls before launch

Use the harness's built-in delegation tools or MCPs first. Verify each worker's effective tools, permissions, and model against its assignment rather than assuming inheritance. Confirm the harness supports:

- **Async launch** with a run ID returning before completion.
- **Completion delivery** and status inspection tied to that run ID.
- **Correlated parent-worker messages** for questions, replies, and changed instructions.
- **Confirmed stop** proving the worker can no longer write.
- **Durable task storage** that survives compaction and reconnection.

Stop and report if a required control is missing.

## 2. Assign work and keep one task record

Staff from ready independent work, dependencies, budgets, and verified limits; there is no task-wide launch quota. Use the **parent model** by default, or record why another model fits.

Maintain one **durable task record** outside expiring notices, keeping secrets and full transcripts out. Give each worker a self-contained brief with:

- **Goal and criteria:** task ID/revision, objective, acceptance criteria, dependencies, and source links.
- **Authority and limits:** allowed tools, approval ceiling, parent contact route, and stop conditions.
- **Ownership:** working directory/ref, starting changes, exact readable/writable paths, and current writer.
- **Return contract:** status, result, changed paths/ref, checks run, uncertainty, blockers, and artifacts.

Track run IDs, launch outcomes, checkpoints, pending questions, and parent assessments in the task record as work progresses.

## 3. Enforce one writer per directory

Allow **one writer per working directory**, including the parent. Mutating tests, builds, formatters, and generators need the writer slot too. Stay read-only while a worker owns the directory.

- Inspect starting changes and ownership before assigning a directory; another directory needs owner approval.
- Keep allowed paths inside the assigned directory; reject symlinks or path traversal escaping it.
- Before reassigning a directory, stop the current writer, confirm it can no longer write, and account for its changes. Never discard partial work just because a run was cancelled.
- Give concurrent readers and reviewers a fixed revision or stable snapshot.

## 4. Launch, yield, and coordinate

Launch asynchronously in the assigned directory, record the run ID and next wake-up event, tell the user what is running, and **yield the turn**. Do not busy-poll, block for the whole run, or duplicate the worker's investigation.

- Route all inter-agent messages through the parent; a reply resolves only its matching pending request.
- On completion or wake-up, update the task record, dispatch ready dependent work within authority, or yield if only workers remain active.
- For checkpoints, crash recovery, reconnection, message correlation edge cases, or harness contract validation, read [references/recovery.md](references/recovery.md).

## 5. Verify and close

Check every handoff against its brief, diff, and evidence. Keep worker-reported checks distinct from independently verified results.

- Give complex edits a fresh-context, read-only review; use separate reviewers for requested standards and spec reviews, and issue a new bounded assignment for fixes instead of promoting a reviewer to writer.
- Report checks as `passed`, `failed`, `blocked`, or `unrun` with reasons.
- Before declaring work done, reconcile every run, accepted and partial change, pending question, and unresolved limit, confirm no child is still active, and close the task record.
