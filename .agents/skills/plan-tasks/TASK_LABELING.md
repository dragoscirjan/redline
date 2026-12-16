# Default task labeling

Use this policy only when the target project has no root `TASK_LABELING.md`.

- **Type.** Assign one type from `initiative, epic, story, task, bug`. Express hierarchy with parent-child links.
- **Priority.** Assign one priority from `priority:p1` through `priority:pN`, where lower numbers mean higher priority. Use the user's requested scale, or reuse the tracker's scale. If neither exists, choose a scale that fits and state it in the plan. Create only the priority levels the plan uses.
- **Topic labels.** Apply relevant labels from `architecture, coding, hld, lld, design, question, documentation`. Apply `wontfix`, `invalid`, or `duplicate` only when already decided. Reuse matching tracker labels first, and create a new label only when existing labels do not cover a needed classification.
- **Recording.** Apply labels natively and keep them out of titles when the tracker supports labels. Create missing labels within the agreed tracker, and report a **blocker** if creation fails or needs permission. If the tracker has no labeling feature, prefix titles instead, for example `[task][priority:p2][documentation] Update the setup guide`.
