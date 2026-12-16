---
name: document-project
description: "Maintain task-based developer documentation during implementation; create or refactor VitePress/MkDocs documentation within approved scope."
---

# Document a project

Help a developer new to the project complete a useful task without the author's help. Assume standard terminal, editor, and tool fluency, and teach project-specific setup, terms, commands, and results. Verify every claim in code without mirroring source folders as the reading order.

## 1. Scope the reader's task

Inspect code, configuration, interfaces, tests, and existing pages to identify the reader's goal, starting point, supported platform, and first **observable** result. Separate supported behavior from observed bugs and planned behavior, and report conflicts or missing evidence instead of guessing.

Locate existing documentation, navigation, build commands, and ownership. Keep the current site usable. A new site, platform migration, or broad legacy cleanup requires its own approved scope.

## 2. Update documentation with behavior

For features, behavior-changing fixes, configuration, and public interfaces, update affected guides, examples, reference entries, navigation, and links in the same change. Read affected pages first, replace obsolete steps, repair gaps, preserve valid content and incoming links, and handle moved pages through the project's approved redirect or link-update rule.

For an internal-only change, give a concrete impact-based reason if no reader documentation needs an update. Keep unrelated cleanup separate. If no site exists, propose the smallest useful baseline and wait for approval.

## 3. Write one usable path

- **Lead with the outcome.** For tutorials and how-to guides, state the result and project-specific prerequisites first, including versions, environment, working directory, inputs, and credentials or permissions. Pick one recommended route, introduce alternatives only when the reader must choose, and keep architecture, maintenance, and release procedures out of first-use guides.
- **Walk one coherent example.** Name starting files and inputs, show copyable commands without shell prompts, and explain placeholders before use. Give one action per step in execution order, putting warnings before destructive, paid, or sensitive operations. Show an **observable** result after each step and state recovery for likely failures.
- **Match the real workflow.** Prefer a supported installer or UI when appropriate, and document required terminal setup directly instead of skipping it or inventing a GUI.
- **Cover reference and architecture pages.** For lookup and design pages, document verified contracts, boundaries, control and data flow, state ownership, and failure paths rather than inventing a tutorial example.

When a guide lacks prerequisites, exact commands, expected results, or failure recovery, read [writing examples and scenario checks](references/examples.md).

## 4. Organize by purpose and platform

Give each page one role: a **tutorial** for one learning example, a **how-to** for a task, a **reference** for lookup, or an **explanation** for why. Navigate by reader questions and actions rather than source directories, and link supporting material instead of repeating it.

For approved site setup, configuration, migration, or build work, read [VitePress](references/vitepress.md) or [MkDocs](references/mkdocs.md). Default an approved new site to VitePress, and keep an existing MkDocs site on MkDocs unless migration is approved.

## 5. Walkthrough, verify, and stop

For task guides, walk every changed procedure from its stated start without relying on unwritten project knowledge. Check prerequisites, files, placeholders, actions, results, and recovery, and repair every gap you find. For reference and architecture pages, verify symbols, entrypoints, control and data flow, links, and diagrams against source. Run examples only with authorization and non-sensitive inputs, keep illustrative output separate from observed results, and keep traceability notes in the review record rather than adding citations beside every step.

Run the site's build and link checks, and inspect navigation, moved links, and assets. A passing build proves neither working examples nor usability.

Report changed paths, covered reader tasks, site checks, executed examples, walkthrough findings, and gaps, keeping an agent walkthrough separate from user testing. Finish only after you update the required documentation or state a concrete no-change reason, with an explicit owner decision for any blocked work. Stop at the verified documentation change.
