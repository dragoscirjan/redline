---
name: background-agents
description: "Compact background delegation with parent-owned decisions, worker handoffs, and recoverable task state."
disable-model-invocation: false
compatibility: Requires asynchronous child execution, completion delivery, correlated parent-worker controls, confirmed stopping, durable task storage, and parent-controlled recovery.
metadata:
  author: dragoscirjan
  version: "1.0.0"
  opencode/slash: "true"
---

# Background agents

When explicitly selected and delegation is authorized, give substantial execution to focused, fresh-context, general-purpose workers. Keep related work together; parallelism is optional. The parent keeps the user conversation, coordination, decisions, integration, and final acceptance.

## 1. Establish authority and controls

Follow project and task permissions. Installation authorizes nothing. Verify each child's effective tools, permissions, model, and context against its assignment; do not assume configuration inherits the parent's restrictions. Setup, experiments, publication, and cleanup require their normal approvals.

Use the harness's default child-delegation interfaces. Prefer integrated tools, actions, or MCPs before choosing external sources. Verify support for:

| Operation                                             | Required evidence                                             |
| ----------------------------------------------------- | ------------------------------------------------------------- |
| Launch a background child                             | Run identity and return before completion                     |
| Receive completion and inspect status                 | Outcome associated with that child                            |
| Exchange questions, replies, and changed instructions | Target, request identity, and correlated receipt              |
| Stop a child                                          | Confirmation that it can no longer write                      |
| Preserve task state                                   | Approved storage retained through compaction and reconnection |

Check live inspection separately. An observer is not interactive attachment.

For any failure, missing capability, uncertain outcome, retry, fallback, or proposed change of model, scope, execution mode, or worker, pause affected work and return to the parent for a decision. Preserve partial effects and record the reason. The parent decides within existing authority and obtains owner approval for authority changes. Workers never substitute, retry, or expand work silently.

## 2. Assign and record work

Choose staffing from ready independent work, dependencies, resources, and verified effective limits. There is no task-wide launch quota. Respect configured budgets, queue work beyond capacity, and keep dependencies sequential. Use the parent model by default; record why an alternative is appropriate. Independent reviews also use fresh contexts.

Maintain one durable task record, separate from expiring completion notices. Record the fields below once and give each worker the relevant fields as its self-contained brief.

| Assignment   | Record                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Purpose      | Task/assignment ID and revision, objective, acceptance criteria, dependencies, source references                               |
| Authority    | Allowed tools and operations, approval ceiling, parent contact route, stop conditions                                          |
| Ownership    | Directory/ref, starting changes, exact readable/writable paths, current writer                                                 |
| Execution    | Run IDs, every launch attempt and outcome, model choice, effective limits                                                      |
| Evidence     | Status and observations, checkpoints, completed work, partial effects, checks and provenance, artifact references              |
| Continuation | Pending questions and control receipts, uncertainty, blockers, remaining work, next action or wake-up event, parent assessment |

Keep secrets and full transcripts out. Update the record at meaningful progress, questions, control events, checkpoints, settlement, and acceptance. Give workers a concise return contract covering status, result, changed paths/ref, checks, uncertainty, blockers, and artifacts.

No nested delegation or direct owner questions. The parent owns worker launches, workspace and version-control operations, publication, cleanup, and acceptance. Workers return uncommitted changes and ask the parent before expanding paths, authority, or shared interfaces. Read-only status and diff inspection is allowed.

## 3. Protect writes

Assign the current task directory/ref after checking starting changes and ownership. Another directory needs owner approval and parent assignment. Resolve allowed paths within that directory; reject escaping symlinks or path traversal. Preserve unrelated work and task-approved history.

Allow one writer per working directory, including the parent. Serialize writers even when paths differ. Tests, builds, formatters, and generators that write outputs, caches, or lockfiles need the writer slot too. The parent stays read-only while a worker owns it. Concurrent readers require stable inputs; reviews use a fixed revision or snapshot.

Before conflicting reassignment, stop or pause the writer, await its tool completion, establish that it can no longer write, and account for its changes. Cancellation does not authorize discarding partial work. Mutating validation also needs a writer assignment against the accepted combined state.

## 4. Launch and remain available

Launch asynchronously in the assigned directory. Record the run ID, supported user controls, and next wake-up event; tell the user what is running, then yield the turn. Do not busy-poll, block for the whole job, or duplicate its investigation. Headless execution uses the runtime's documented event loop instead of claiming interactive availability.

On completion or another wake-up, reconcile the record and dispatch ready dependent work within authority and limits. If only workers remain active, yield. Answer questions at supported runtime boundaries without promising instant response. Distinguish a separate user question from a changed assignment.

Route all inter-agent communication through the parent. A reply resolves its specific pending request; steering is not that reply. Identify message kind, assignment revision, run/target, request, evidence, uncertainty, and requested action. Reuse transport identifiers. Distinguish send attempt, queue acceptance, consumption, and compliance, as well as stop request and settlement. Verify effects separately from delivery. Reconcile duplicate, stale, or late messages with the current record; they confer no new authority or ownership.

Keep messages concise. Any language, pseudocode, or structured notation is permitted if intent, constraints, identifiers, evidence, uncertainty, and ownership remain clear. Expand ambiguous notation; detailed logs belong in artifacts.

## 5. Checkpoint and transfer

Checkpoint at milestones and before planned handoff or replacement. Context telemetry is optional. Retain completed work and exclusions, partial changes, checks and provenance, pending questions, uncertainties, artifact references, remaining work, and the next observation.

Only the parent authorizes and launches a successor. Automatic worker relaunch is prohibited. Request a checkpoint and worker return before planned replacement. Transfer ownership only after the parent verifies settlement and accounts for changes.

Give a fresh successor the concise checkpoint and source/artifact references, not the full transcript. Revalidate changing refs, files, permissions, limits, and dependencies. Keep completed effects excluded and reconcile uncertain effects before continuing. After a crash, inspect current effects against the last valid checkpoint; a final handoff may not exist. After reconnection, inspect recorded runs before launching replacements.

## 6. Assess, verify, and finish

The parent checks each handoff against its assignment, diff, and evidence. Distinguish worker-reported checks from independently verified results. Complex mutations receive fresh-context, read-only review; requested Standards and Spec reviews use separate reviewers. Corrections need a bounded assignment, not implicit promotion of a reviewer to writer.

Validate the contract with ordinary execution, a denied or failed operation, changed direction, writer cancellation with partial effects, handoff without telemetry, and reconnection after notice expiry. Check assignment authority, correlated communication, exclusive ownership, parent-controlled recovery, and completed-work exclusions. Record runtime/version, mode, limits, storage retention, and evidence. Live fixtures and failure injection need separate owner authorization.

Report checks as passed, failed, blocked, or unrun with reasons. Static checks and basic output smoke tests do not prove live orchestration behavior or runtime compatibility.

Before declaring completion, reconcile every run and launch attempt, accepted and partial changes, pending questions, verification, and unresolved limitations. No child may remain active for work declared finished. Close the durable record with outcomes and artifacts; final acceptance stays with the parent.
