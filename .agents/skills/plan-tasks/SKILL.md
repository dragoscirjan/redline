---
name: plan-tasks
disable-model-invocation: true
description: Divide an agreed specification or clear scope into bounded, verifiable tasks with explicit dependencies and completion evidence.
---

# Plan tasks

Slice agreed work into bounded tasks that another implementer can finish and verify without repeating the design discussion.

1. **Load scope and labels.** Read the agreed scope, comments, and affected code and tests. For project work, load the project root's `TASK_LABELING.md` if it exists; otherwise load [TASK_LABELING.md](TASK_LABELING.md). Load only the selected file. Stop and ask if the selected file is unreadable or contradictory.
2. **Slice by deliverable.** Size each task as one independently reviewable **vertical slice**, keeping setup, tests, and documentation inside the slice that needs them. Small scope can stay a single task. For compatibility-sensitive refactors, use **expand-contract** steps and name the shared integration check when intermediate steps cannot pass alone.
3. **Define every task.** Give each task four fields:
   - **Deliverable.** State what ships and its boundaries.
   - **References.** List covered requirement IDs and inspected paths or interfaces.
   - **Proof.** Give exact commands or checks verified in this project.
   - **Dependencies.** Separate hard **blockers** from preferred order, and list unresolved decisions and outputs needed by later tasks.
4. **Audit coverage.** Verify that every in-scope requirement maps to a task, the dependency graph has no cycles, and every check tests its own deliverable.

Draft the plan in chat by default, and confirm the target, sizing, and dependencies before writing to a tracker. When writing, apply the loaded labeling policy and use native parent-child and blocking links where supported, or task IDs in descriptions otherwise. Stop at the plan and name the first ready task.
