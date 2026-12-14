# Default task labeling

Use this policy only when the target project has no root `TASK_LABELING.md`.

## Task types

Assign one type to each task from this list: `initiative, epic, story, task, bug`.

Use parent-child relationships to express hierarchy.

## Priorities

Assign one priority using `priority:p1` through `priority:pN`. Lower numbers indicate higher priority. `N` is the number of priority levels for the project, with no fixed maximum.

Use the user's requested scale. Otherwise, reuse the destination's established scale. If neither exists, choose a scale suited to the project's needs and state it in the plan.

Create only the priority labels needed by the plan.

## Additional labels

Apply relevant labels from this vocabulary:

`architecture, coding, hdl, lld, design, question, documentation`

Apply `wontfix`, `invalid`, or `duplicate` only when that disposition has been established.

Reuse existing labels with the same meaning. Create additional labels when they express a useful classification that existing labels do not cover.

## Recording labels

Use the destination's labeling feature. Create missing labels needed by the plan within the authorized destination.

If label creation fails or requires additional permission, report the blocker.

Keep labels out of task titles when the destination supports labels. If it has no labeling feature, prefix titles with bracketed labels, for example:

`[task][priority:p2][documentation] Update the setup guide`
