# Documenting Redline

## Audience and tasks

Write for developers familiar with Git, terminals, and standard tools but new
to Redline. Cover installation, model setup, local/PR review, findings,
troubleshooting, and safe contribution. Explain project-specific prerequisites,
actions, results, and limits; keep architecture/releases out of first review.
Distinguish usable behavior on the documented revision from planned targets.

## Sources and ownership

- `README.md`: introduction and first-use/contributor links.
- `docs/`: guides, references, architecture, benchmarks, and maintenance;
  `docs/get-started/`: install, configuration, first review.
- `docs/.vitepress/config.ts`: navigation, sidebar, and `DOCS_BASE`.
  Register new product pages here.
- `AGENTS.md`, `CONTRIBUTING.md`, `VALIDATION.md`: workflow, contribution,
  and check authority. Preserve it when documenting commands.
- `docs/.vitepress/dist/` and `docs/.vitepress/cache/`: generated; rebuild,
  never author edits.

Keep CLI/Actions references aligned with interfaces and docs with implementation.
Use `docs/roadmap.md` and accepted design records for plans, not policy or
delivery claims. The planned forges/editors in `CONTRIBUTING.md`, including
IntelliJ, are not supported integrations.

## Writing and maintenance

During implementation and documentation work, follow
`.agents/skills/document-project/SKILL.md`. Before drafting/revising docs,
also follow `.agents/skills/asd-ste100-technical/SKILL.md` and
`.agents/skills/unslop/SKILL.md`. Missing prerequisites follow `AGENTS.md`'s
stop/report/approval rule.

Assess impact during implementation: update affected guidance, examples,
references, and navigation in the same change, or give a concrete no-change reason.
Refactor unclear affected material rather than append repetition; unrelated
cleanup/site rewrites require separate approval.

Write plainly, label planned/deferred behavior, and preserve exact identifiers,
security warnings, required input groups, and CLI/Docker/isolated-Actions
distinctions. Use public schemas/interfaces and safe examples, never real
credentials or private configuration. Link canonical configuration/release
guidance rather than duplicate lists. Installed diagram skills do not authorize
site changes, publication, or toolchain changes.

## Toolchain and commands

Keep the approved VitePress site and its configuration, theme, plugins, commands,
package manager, and Python environment. `docs/.vitepress/config.ts`,
`package.json`, `pnpm-lock.yaml`, and `mise.toml` own configuration/tooling.
Do not initialize a competing site or change tools merely to write docs.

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
