# Documenting Redline

## Audience and tasks

Write `docs/` for Redline users first. Assume familiarity with Git, terminals,
and standard tools, but no knowledge of Redline or its implementation. Cover
installation, model setup, supported review workflows, findings, and
troubleshooting. Explain prerequisites, actions, results, and limits. Keep
contributor setup, architecture, contracts, and release procedures outside the
user journey. Distinguish usable behavior on the documented revision from plans.
Name the documented distribution and revision. Do not present an unreleased
candidate as the published npm package or advertise gated integrations as usable.

User instructions MUST be agnostic of the tools, libraries, frameworks, and
data sources used to build or implement Redline. Mention one only when users
need that knowledge to install, configure, use, or troubleshoot Redline.
Explain user-visible behavior, options, requirements, and limits instead of
internal mechanics. Keep implementation choices and their rationale in
`architecture/`.

## Website structure and presentation

Keep these user-facing sections as the canonical topic map. Add task pages
within the matching section instead of organizing navigation by source modules.

- `docs/index.md`: product overview, local review example, and first-use actions.
- `docs/get-started/`:
  - `index.md`: prerequisites and installation of an identified distribution.
  - `configuration.md`: initialize, inspect, and edit private model configuration.
  - `first-review.md`: run a local review and recognize its result.
- `docs/guides/`:
  - `index.md`: choose a task.
  - `select-changes.md`: committed, staged, unstaged, and untracked changes.
  - `results.md`: findings, coverage, omissions, and saved reports.
  - `models-and-budgets.md`: choose supported protocols and execution budgets.
  - `mcp.md`: configure trusted tools and understand their access.
  - `docker.md`: use an identified container candidate within its stated limits.
  - `troubleshooting.md`: recover from setup and review failures.
- `docs/reference/`:
  - `index.md`: choose a lookup topic.
  - `cli.md`: commands, options, and exit status.
  - `configuration.md`: settings, defaults, credentials, and precedence.
  - `artifacts.md`: report files, fields, and source-validation limits.
  - `security.md`: source disclosure, execution, credentials, and container limits.
  - `support.md`: supported capabilities and unavailable or planned behavior.

Engineering documentation belongs in the separate `architecture/` site, governed
by `ARCHITECTURE.md`, not in the primary user-documentation hierarchy. Existing
`docs/contributing/` routes remain available until a separately approved migration
maps their technical content to engineering locations and preserves incoming links.

Use a VitePress home layout with a short purpose statement, a primary Get started
action, a secondary results/reference action, and a small verified example.
Keep checkout builds, module APIs, issue histories, and design proposals off the
homepage. Put necessary source-disclosure, cost, and execution warnings before
the relevant user action, with links to fuller safety guidance.

Primary navigation contains Get started, Guides, and Reference. Group the user
sidebar by those tasks. Enable local search and preserve appearance controls,
on-page outlines, and a useful next-page sequence. Order first use as
installation, model configuration, first review, then results.

Expose the engineering site only through a low-prominence footer or secondary
utility link once that site is available. Until an approved migration, existing
`/contributing/` pages keep their separate sidebar. Exclude implementation-only
pages and compatibility pointers from user search. Engineering pages must never be
prerequisites for ordinary use. Link authoritative root policy instead of copying
it. A required unavailable distribution or capability must remain an explicit
limitation, not an instruction to improvise contributor setup.

Preserve useful incoming URLs and anchors when reorganizing pages. Update owned
links and use concise compatibility pointers for moved pages, outside primary
navigation and search. Preserve documentation assets and accurate technical
material when an approved migration moves it into `architecture/`.

Runtime refactors must preserve the user-first website and reading paths.
Replacing runtime internals does not authorize replacing user documentation
with an implementation status report or module index.

## Sources and ownership

- `README.md`: introduction and first-use/contributor links.
- `docs/`: user documentation following the topic map above.
- `architecture/`: engineering documentation governed by `ARCHITECTURE.md`.
- `docs/contributing/`: existing secondary pages, preserved until an approved
  migration establishes their canonical engineering locations.
- `docs/.vitepress/config.ts`: navigation, sidebar, and `DOCS_BASE`.
  Register new product pages here.
- `AGENTS.md`, `CONTRIBUTING.md`, `VALIDATION.md`: workflow, contribution,
  and check authority. Preserve it when documenting commands.
- `docs/.vitepress/dist/` and `docs/.vitepress/cache/`: generated; rebuild,
  never author edits.

Keep CLI/Actions references aligned with interfaces and docs with implementation.
Use clearly labeled roadmaps and design records for plans, not policy or
delivery claims. Existing records under `docs/contributing/` remain until an
approved engineering catalog maps their migration. The planned forges/editors
in `CONTRIBUTING.md`, including IntelliJ, are not supported integrations.

## Writing and maintenance

During implementation and documentation work, follow
`.agents/skills/document-project/SKILL.md`. Before drafting/revising docs,
also follow `.agents/skills/asd-ste100-technical/SKILL.md` and
`.agents/skills/unslop/SKILL.md`. Missing prerequisites follow `AGENTS.md`'s
stop/report/approval rule.

Assess impact during implementation: update affected guidance, examples,
references, and navigation in the same change, or give a concrete no-change reason.
For every added or changed user-facing capability, command, option,
configuration setting, integration, or workflow, update the affected user guides,
reference, examples, and navigation in the same change. For implementation-only
additions, follow `ARCHITECTURE.md`. Do not defer documentation to later work.

Whenever a user-documentation page, section, or workflow is added, moved, or
removed, update this document's topic map and placement rules to cover the
addition or change. Obtain the required exact-diff approval before editing this
protected file. Keep the approved structure and the actual site aligned.

Refactor unclear affected material rather than append repetition; unrelated
cleanup/site rewrites require separate approval.

Write plainly, label planned/deferred behavior, and preserve exact identifiers,
security warnings, required inputs, and CLI/Docker/isolated-Actions
distinctions. Use public schemas/interfaces and safe examples, never real
credentials or private configuration. Link canonical configuration/release
guidance rather than duplicate lists. Installed diagram skills do not authorize
site changes, publication, or toolchain changes.

## Toolchain and commands

Keep the approved VitePress site and its configuration, theme, plugins, commands,
package manager, and Python environment. `docs/.vitepress/config.ts`,
`package.json`, `pnpm-lock.yaml`, and `mise.toml` own configuration/tooling.
Do not initialize a competing site or change tools merely to write docs.
The separate engineering site follows `ARCHITECTURE.md` and shares the locked
toolchain. This policy does not initialize or configure that site.

Preserve any approved documentation system, including MkDocs. If systems compete
or ownership is unclear, ask before choosing or changing configuration. With no
approved site, keep existing Markdown; propose VitePress by default or MkDocs
if the owner chooses, and obtain baseline approval before setup. For received
built docs, generate in the owning repository; do not edit output or initialize
a source site here. Select by approved configuration/owner decision, never
language alone. Setup, dependencies, themes, migrations, and deployment require
their applicable approval.

From the approved repository root, use `CONTRIBUTING.md`'s locked tools/dependencies
and prefer these Mise tasks:

| Task                   | Command                 | Result                                             |
| ---------------------- | ----------------------- | -------------------------------------------------- |
| Edit                   | `mise run docs:serve`   | `pnpm run serve`, VitePress dev server             |
| Build                  | `mise run docs`         | `pnpm run docs`, generates `docs/.vitepress/dist/` |
| Preview after building | `mise run docs:preview` | `pnpm run docs:preview`                            |

Local base is `/`. The parked documentation publication workflow uses
`DOCS_BASE=/projects/redline/`; it is not active scaffold automation. Preserve
its ownership/approval rules. Local validation never authorizes deployment.

## Verification

Run `VALIDATION.md`'s documentation checks and report builds, executed examples,
agent walkthroughs, and actual user testing separately. Rendering does not prove
usability. Required documentation is part of completion; blocked docs/checks
require a reported gap and explicit owner decision before claiming completion.
