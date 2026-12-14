---
name: plan-tasks
disable-model-invocation: true
description: Divide an agreed specification or clear scope into bounded, verifiable tasks with explicit dependencies and completion evidence.
---

# Plan tasks

Divide agreed work into tasks that another implementer can complete and verify without repeating the design discussion.

## 1. Establish the planning inputs

Confirm the destination and output format. Ask the user when either is unclear.

Read the full specification or agreed scope, relevant comments, and affected code and tests. A separate specification document is optional when direct scope is sufficient.

For a project-bound plan, load `TASK_LABELING.md` from the target project's root if that file exists. Otherwise, load this skill's bundled [TASK_LABELING.md](TASK_LABELING.md). Load only the selected file. The project policy replaces the bundled default.

If the selected policy cannot be read or contains conflicting instructions, report the problem and ask for clarification.

Continue when the scope, destination, format, and labeling policy are settled.

## 2. Define reviewable deliverables

Size each task around a deliverable worth reviewing independently. Prefer a working end-to-end slice where it fits. Keep setup, tests, and documentation with the deliverable that needs them. Small work may need one task.

For every task, state its deliverable, boundaries, covered requirements, completion evidence, and results needed by later tasks. Include inspected paths or interfaces where useful. Record genuine blockers and unresolved decisions. Use only commands and interfaces supported by project evidence.

For wide refactors, use expand-contract sequencing when compatibility requires it. If steps cannot pass independently, name their shared integration check rather than claiming each passes alone.

## 3. Check coverage and hand off

Account for every in-scope requirement. Check dependency cycles and confirm that every completion check tests its promised result. Distinguish blocking dependencies from preferred ordering. Present the breakdown for review of task size and dependencies.

Apply the selected labeling policy when recording tasks in the agreed destination.

Use native parent-child and blocking relationships where supported. Otherwise, record those relationships in task descriptions using task identifiers or links. Keep blocking dependencies distinct from preferred ordering.

Stop at the plan or blocking questions and name the next ready task. Starting work, launching workers, or publishing beyond the agreed destination requires the applicable project gates and authorization.
