---
name: instruction-maintenance
description: "Audit and propose exact fixes when project instructions, routing metadata, dependencies, or active skills conflict, break, or go stale; wait for human approval before editing."
metadata:
  author: dragoscirjan
  version: "2.0"
  opencode/slash: "true"
---

# Maintain agent instructions

Audit broken, conflicting, or stale instructions and propose the smallest verified fix. Loading this skill authorizes read-only audit and proposal drafting only. Never edit instructions without explicit human approval of the exact shown proposal.

## 1. Confirm the mismatch

Base every finding on concrete evidence such as a user correction, failed step, dead link, contradicting rule, missing route, dependency cycle, or active skill guidance that conflicts with the workflow.

Read startup instructions first, then load only the deferred documents or active skill files needed to verify the mismatch. Classify each affected link as a trigger route, skill dependency, phase handoff, or reference, and check for cycles or ambiguity. Distinguish editable local files from external or upstream-only skills, which need a local override, adaptation proposal, or upstream report instead of silent edits to cached installs. Continue only when evidence confirms the mismatch.

## 2. Choose timing and scope

- **Blocking mismatch.** If the mismatch breaks a mandatory gate or safe execution, stop the affected phase and present the proposal immediately.
- **Non-blocking mismatch.** If a clear safe path remains, finish the current task without interrupting it, then present the proposal or offer to track it as an issue.

Preserve security boundaries, mandatory gates, validation rules, and owner authority unless proposing a separate protected-rule change. Mandatory gates need mandatory routes rather than optional model discovery.

## 3. Present the proposal and wait

Pick the proposal tier that matches the risk:

- **Mechanical drift.** Use for dead links, stale paths or skill names, typos, and catalog-path mismatches that change no rule or behavior. Show the observed mismatch, the exact diff, and the check you will run.
- **Policy, routing, or behavior change.** Use for any new or changed rule, routing trigger, declared skill dependency, skill behavior edit, or protected-rule change. Read [the full proposal contract](references/approval-proposal.md) and present the full proposal.

Stop until the human explicitly approves the shown proposal after reading it. The original task, a user correction, silence, approval of a different proposal, or a standing improvement request never authorizes edits. Approval covers only the shown files and edits; merging and releasing remain outside this workflow.

## 4. Apply, verify, and report

Apply only the approved edits within normal project gates. Keep startup instructions compact, detailed procedures deferred, and phase handoffs conditional, updating approved stale names, paths, catalogs, and examples together. If new evidence, extra files, or protected-rule impacts appear, stop and present a revised proposal.

Run every applicable check on the changed files. Report the approved proposal, changed files, instruction-graph effects, `passed`, `failed`, or `unrun` checks, unresolved drift, and whether a harness reload is needed before future sessions pick up the change.
