# Validating Redline

## Required checks

Read before validating, committing, pushing, or publishing. Run configured
checks from the approved Redline working-directory root with the tools and
locked dependencies from `CONTRIBUTING.md` available.

Do not invent commands or thresholds, install or reconfigure tools, change
installer policy, or weaken a gate without explicit owner approval. Stop
and report missing tools rather than installing substitutes.

### Local project gate

Run this gate before pushing:

```bash
mise run validate
```

The gate runs these tasks in order and stops on the first failure:

1. `mise run typecheck` checks TypeScript without emitting files.
2. `mise run test` runs the vitest and bats suites against TypeScript source.
   Node/Bun compatibility is enforced by no-emit type checking and the
   source-runtime integration matrix.
3. `mise run docs` builds the VitePress site.

Dependency setup follows `CONTRIBUTING.md`. If installation is approved, use
`pnpm install --frozen-lockfile` and preserve `pnpm-workspace.yaml` installer,
override, and minimum-release-age policy. Stop and report missing tools rather
than installing or reconfiguring them without approval.

### Every change

- Review status and the complete diff. Keep changes within approved scope and preserve unrelated work.
- Check documentation, examples, paths, and links against implemented behavior.
- Report each check as passed, failed, not run, or unsupported. An unexecuted check has not passed.
- Run `git diff --check` and inspect `git status`.
- Check affected Markdown references, command examples, and headings.
- State failures, unrun checks, and remaining risks without claiming success.

Tests use temporary directories and repositories and must not mutate the source
checkout. Live-model tests and network tests beyond loopback remain opt-in.
Preceding-runtime live-harness checks are legacy compatibility evidence, not
proof of the direct runtime. Never execute untrusted pull request code,
scripts, builds, tests, or installers during a review.

### Documentation

Use `DOCUMENTATION.md` for the approved engine, configuration, sources, and canonical commands.
Redline's existing engine is VitePress. Preserve its navigation and generated-output boundaries. The existing full gate
builds the site; no separate link-checking or usability-test tool is configured.

Check affected relative links, headings, navigation entries, and examples
against source evidence. Walk changed instructions from their stated starting
point and report missing prerequisites or steps. Execute examples only when
authorized and safe. Distinguish a site build, executed examples, an agent
walkthrough, and actual user testing; none substitutes for the others.

### Configured CI checks

`.github/workflows/ci.yml` separately configures deterministic benchmark
evidence checks, actionlint workflow checks, the harness matrix, local-CLI
platform jobs, and Node/Bun source-runtime jobs. These are configured CI
checks, not evidence that they executed or that the direct runtime is
delivered. Keep their scope separate from the local gate.

## Instruction changes

When instruction documents or routes change:

- Confirm approval of the exact affected paths and diffs before mutation.
- Check phase routes, references, required targets, load order, dependency closure,
  cycles, conflicts, duplication, and ambiguity against the installed skills.
- Preserve safety, owner authority, validation, and publication requirements.
  Record separate approval for protected-rule changes.
- Confirm that active instruction routes do not require the removed root
  `CLAUDE.md`. Keep historical installation records unchanged.
- Walk the changed workflow for both owner-selected locations: a clean current
  checkout and an approved separate worktree. This is a static walkthrough,
  not permission to create branches or workspaces as a test.
- Separate implemented behavior from planned requirements and legacy evidence.
  Confirm no project-owned `*.old` files or directories remain and active
  instructions do not require legacy-source inspection or reuse. Do not extend
  this check into Git internals, dependency trees, or other worktrees.
  Static checks are not proof of live agent loading or product compatibility.
- Leave skills and installation locks untouched during instruction-only work.
  Report historical manager records as historical; do not rewrite them or run
  synchronization helpers merely because instructions changed.

### Separately approved skill installation or synchronization

Apply these additional checks only when that work is separately approved:

- Match each selected directory to its frontmatter name and description.
  Verify required dependencies, complete support files, legal notices,
  canonical `.agents/skills/<name>/` paths, approved exclusions, and exact
  source revisions or adaptations.
- Check installation data for portable provenance, secrets, and unintended
  absolute or temporary paths. Skills CLI alone owns `skills-lock.json`;
  do not hand-edit its receipts or treat legacy receipts as current manager state.
- Verify discovery for the coding-agent environments selected in the approved
  installation scope. Pi/OpenCode discovery here concerns contributor tools,
  not a production Redline runtime dependency. Distinguish static discovery
  evidence from observed runtime loading.
- For selected Claude projections, require exactly
  `.claude/skills/<name> -> ../../.agents/skills/<name>`. Verify runtime
  discovery when available; report unavailable checks honestly.
- For helper-based synchronization, generate `.agents/ai-assets.lock.json`
  only through the personal `sync-my-skills` helper's approved plan/apply
  workflow. Check source pins, selections, removals, adaptations, reviewed
  instructions, managed files, and projections. Run the helper's
  `status --root <working-directory>` check after applying.
- For approved direct Skills CLI commands, validate against the approved source
  revisions, exact commands, adaptations, package requirements, and CLI-owned
  receipts. Do not invoke synchronization helpers or change
  `.agents/ai-assets.lock.json` as part of that path.
- Read legacy records without treating them as approval to adopt or overwrite
  instructions. Record conflicts, retained assets, rerun requirements, and
  unverified discovery.

The existing Vitest configuration selects `test/**/*.test.ts`. Imported skill
support tests are not automatically Redline project tests. Review their network
effects and repository assumptions before proposing a separate test run.
The former synchronization-manager support suite invoked Skills CLI and
asserted upstream-specific documentation; its removal does not authorize
running replacement personal-manager tests as part of Redline's ordinary gate.
Report separate support suites as not run unless an applicable test plan is approved.

## Limitations

The local gate does not include formatting, linting, duplication analysis,
dependency vulnerability audits, recorded review-quality evaluation, or
Git hooks. Do not claim those checks passed or add no-op replacements.
Adding them requires a separate reviewed change.

A passing local gate does not prove live model quality, forge comment
publication, production action compatibility, or delivery of the direct
model/MCP runtime. Preceding-runtime and archived evidence does not prove
new-runtime behavior.

No separate documentation link-checking or usability-test tool is
configured. Rendering does not prove example correctness, reader
comprehension, actual service behavior, or production compatibility.

## Completion

Report each applicable check as passed, failed, not run, or unsupported.
An unexecuted check has not passed. Include changed paths, documentation
impact, failures, unrun checks, remaining risks, and owner actions.

If required checks or documentation are blocked, report the gap and obtain
an explicit owner decision before calling the work complete. Obtain approval
before installing or reconfiguring tools, suppressing failures, lowering
thresholds, or replacing a missing gate with a no-op.

### Before publication

Before pushing or opening a pull request, report the files, check results,
unrun checks and reasons, remaining risks, and owner actions. Include the
active branch, absolute working directory, and separate-worktree status
required by `AGENTS.md`.

Validation does not grant permission to commit, push, publish, merge, or
release. Follow `AGENTS.md` for authority.
