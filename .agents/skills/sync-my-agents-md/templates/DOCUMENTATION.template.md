<!-- AUTHORING: Apply the skill's baseline and adaptation rules to every section and placeholder, including the inline prompts below. Preserve predefined content as the baseline. Fill facts from verified evidence; add instructions only for an evidenced gap and with owner approval of the exact diff. Leave unnecessary extension slots empty. Propose necessary project-specific substitutions separately from new policy. -->

<!-- DOCUMENTATION_PLATFORM: Use the same owner-selected platform for user and architecture documentation. Inspect existing choices; ask if none is settled or they conflict. Adapt copied product terminology and platform-specific wording, paths, configuration, navigation, references, and verified commands in the proposed output. Synchronization does not create or migrate a site. -->

<!-- PROJECT_NAME: Use the project name established by repository metadata or existing documentation. Ask the owner if authoritative sources disagree. -->

# Documenting {{PROJECT_NAME}}

## Audience and boundaries

Write `docs/` for Redline users familiar with Git and terminals, not its implementation. Explain prerequisites, actions, results, and limits.

User instructions MUST stay implementation-agnostic. Mention tools, libraries, frameworks, or data sources only when needed to install, configure, use, or troubleshoot Redline. Keep implementation choices and rationale in `arch/` under `ARCHITECTURE.md`. Exclude contributor setup, architecture, contracts, and release procedures from user journeys.

Identify the distribution and revision. Never present plans or gated capabilities as usable, or unreleased candidates as published packages. Unavailable prerequisites are limitations, not reasons to substitute contributor setup. Runtime refactors MUST preserve user journeys, not replace them with implementation inventories.

<!-- AUDIENCE_AND_BOUNDARIES: Identify the project's actual readers, assumed knowledge, and supported tasks from evidence or owner decisions. Adapt copied product terminology in the proposed output. Add reader rules beyond the baseline only for an evidenced gap with approval of the exact text; leave unnecessary extensions empty. -->

{{AUDIENCE_AND_BOUNDARIES}}

## Topic map

Organize by user tasks, not source modules. Add pages within these sections:

<!-- TOPIC_MAP: Derive the proposed page map from supported user tasks and the existing documentation structure. Replace product-specific review, model, and integration examples with applicable project topics; do not copy this example inventory as a mandatory page list. Preserve canonical locations and incoming links, ask about unresolved placement, and obtain approval before adding or restructuring pages. -->

- `docs/index.md`: product overview, verified local-review example, and first-use actions.
- `docs/get-started/`:
  - `index.md`: prerequisites and installation.
  - `configuration.md`: initialize, inspect, and edit private model configuration.
  - `first-review.md`: run a review and recognize its result.
- `docs/guides/`:
  - `index.md`: choose a task.
  - `select-changes.md`: committed, staged, unstaged, and untracked changes.
  - `results.md`: findings, coverage, omissions, and saved reports.
  - `models-and-budgets.md`: supported protocols and budgets.
  - `mcp.md`: trusted tools, optional indexing, and access.
  - `docker.md`: identified container candidates and limits.
  - `troubleshooting.md`: setup and review failures.
- `docs/reference/`:
  - `index.md`: choose a lookup topic.
  - `cli.md`: commands, options, and exit status.
  - `configuration.md`: settings, defaults, credentials, and precedence.
  - `artifacts.md`: reports, fields, and source-validation limits.
  - `security.md`: disclosure, execution, credentials, and container limits.
  - `support.md`: supported, unavailable, and planned capabilities.

## Presentation and ownership

Use the VitePress home layout with Get started as the primary action and results/reference as secondary. Keep checkout builds, module APIs, issue histories, and design proposals off the homepage. Put disclosure, cost, and execution warnings before relevant actions.

Navigation contains Get started, Guides, and Reference. Preserve local search, appearance controls, outlines, and next-page links. Order first use as installation, configuration, review, then results.

Engineering documentation is never a prerequisite for ordinary use. Link its available site through a secondary utility/footer link. Preserve `docs/contributing/` and its separate sidebar until an approved migration supplies replacements. Exclude implementation-only pages and compatibility pointers from user search. Preserve incoming URLs, anchors, assets, and accurate technical content when moving pages.

`README.md` owns introductory links. `docs/.vitepress/config.ts` owns navigation, sidebar, and `DOCS_BASE`; register product pages there. Rebuild generated `docs/.vitepress/dist/` and `docs/.vitepress/cache/`, never edit them.

<!-- SOURCES_AND_OWNERSHIP: Record verified source directories, navigation/configuration owners, maintainers, and generated-output boundaries for the shared selected documentation platform. Adapt platform-specific paths from evidence. Add ownership rules only for an evidenced gap with approval of the exact text; reference canonical explanations instead of duplicating them. -->

{{SOURCES_AND_OWNERSHIP}}

## Writing and maintenance

During implementation/documentation, follow `document-project`. Before drafting or revising documentation, also follow `asd-ste100-technical` and `unslop`.

For every implementation change, update affected guides, references, examples, and navigation together, or explain concretely why no user-documentation update is needed. Assess implementation-only work under `ARCHITECTURE.md`. Fix unclear affected material instead of adding repetition; unrelated cleanup needs separate approval.

When pages, sections, or workflows are added, moved, or removed, update this topic map and placement rules. Obtain exact-diff approval under `AGENTS.md` before changing this file.

Preserve exact identifiers, required inputs, warnings, and CLI/Docker/isolated-Actions distinctions. Use public interfaces and safe examples, never real credentials or private configuration. Link canonical policy and configuration/release guidance instead of copying it.

<!-- WRITING_AND_MAINTENANCE: Preserve the baseline writing and update requirements and applicable existing guidance. Propose additional project-specific rules only when evidence identifies a missing requirement, with approval of the exact text. Leave this slot empty rather than restating the baseline. -->

{{WRITING_AND_MAINTENANCE}}

## Toolchain and commands

<!-- TOOLCHAIN_AND_COMMANDS: Record the shared owner-selected documentation platform and its verified versions, configured commands, working directories, public environment inputs, and execution limits. Ask if the platform is unresolved or differs between user and architecture documentation. Distinguish configured commands from executed results; synchronization does not authorize setup, migration, or deployment. -->

{{TOOLCHAIN_AND_COMMANDS}}

## Verification

Keep the approved VitePress configuration, theme, plugins, and locked toolchain. Follow `CONTRIBUTING.md` and configured Mise documentation tasks. Preserve other approved systems; ambiguous ownership, new setup, migrations, tool changes, and deployment need approval. For received built documentation, regenerate in its owning repository rather than editing output or initializing another site.

Follow `VALIDATION.md`. Check builds, links, headings, navigation, examples, and commands. Report builds, executed examples, agent walkthroughs, and human testing separately. Rendering does not prove usability. Blocked required documentation/checks need a reported gap and explicit owner decision before completion.

<!-- VERIFICATION: Identify applicable configured checks and their canonical instructions. Add a new verification requirement only for an evidenced gap with approval of the exact text. Distinguish build results, executed examples, agent walkthroughs, and actual user testing; report unavailable checks and never claim an unexecuted check passed. -->

{{VERIFICATION}}
