---
name: sync-my-agents-md
description: Generate or update AGENTS.md and selected instruction documents from project evidence and maintained templates.
disable-model-invocation: true
license: MIT
---

# Sync project instructions

1. **Inspect the project.** Follow applicable project rules. Default to the project root; preserve nested scopes unless their changes are approved. Inspect existing instructions and their references, relevant code, configuration, tests, documentation, issues, and available project-scoped memory. Record evidence, missing targets, and coverage gaps. Inspect first-party material without reading secrets or executing unfamiliar code.

2. **Reconcile the templates.** Read every bundled `templates/*.template.md`, relative to this skill. Use one unchanged snapshot and record its available version or revision. Use no remote substitutes. Templates describe document content, not this workflow. Derive each output filename by replacing the terminal `.template.md` with `.md`.

   - **Select.** Only `AGENTS.md` is mandatory. Select optional documents when their content needs a separate canonical home; ask when placement is unclear. Include `CLAUDE.md` when requested or already used. Preserve custom documents without matching templates and their valid routes unless changes are approved.
   - **Retire deliberately.** For each existing templated document not selected, ask whether to keep or delete it. Kept files remain unchanged and receive no generated route. Inspect inbound references and preserve applicable requirements in selected documents before proposing retirement.
   - **Draft and clarify.** Follow each template's content requirements. Preserve valid project policy, custom content, and canonical ownership. Investigate unknowns, then ask independent unresolved questions together and wait for answers. Distinguish implemented facts, intended policy, configured commands, and executed results. State important verified absences; omit inapplicable sections and empty headings.
   - **Order.** Resolve supporting documents in prerequisite order, then `AGENTS.md`, then selected adapters that depend on it. Ordinary cross-links do not establish prerequisites. Stop affected work for missing required instructions, contradictory templates, or genuine prerequisite cycles.
   - **Approve.** Show every affected path and its exact diff, including additions and deletions. Prefer the smallest necessary edits. Identify changes to security, mandatory gates, validation, or owner authority separately. Obtain explicit approval before writing; changed inputs or substantive proposals require renewed approval.
   - **Apply and verify.** Recheck inputs, template contents, existing changes, and local branch/workspace rules. Use one writer and preserve unrelated work. Write supporting documents before entry points. Remove template comments and unresolved placeholders. Leave no authoring text, unresolved placeholders, guessed commands, secrets, or personal machine paths. Check routes, paths, scopes, prerequisites, and approved changes. Run applicable authorized checks and report files, template provenance, results, and gaps. Distinguish static checks from executed checks and live harness loading. No change is a valid result.

Dependencies here are instruction documents, not skill packages. This operation does not install skills or tools, execute templates, run setup, change trust settings, commit, or publish. Report blockers instead of inventing substitutes or claiming completion.
