# Create a temporary orchestration lane

Read before planning an owner-approved temporary writable lane alongside a canonical task workspace.

- **Naming:** Use `${CANONICAL_REF}--lane-${LANE_KEY}` with a single safe path component for `LANE_KEY` (for example, `change/issue-42--lane-worker-a` at `<repository>--workspaces/issue-42--lane-worker-a`). Keep `--lane-` reserved for temporary lanes only.
- **Base:** Pass `--base "${CANONICAL_REF}"` explicitly. Lanes never default to trunk or branch from another lane.
- **Isolation:** Give each concurrent writer exclusive files or a clear contract boundary and its own sibling workspace, with one writer per workspace.
- **Reuse:** Before reusing a lane, inspect status and provenance to confirm all changes belong to this task and owner. Unrelated or uncertain changes block assignment.

Plan and apply through the main helper and its exact-plan approval gate. Lane creation grants no cleanup authority.
