# Validating Redline

## Required checks

Read before validating, committing, pushing, or publishing. Work from the approved
repository root. Follow `CONTRIBUTING.md` for locked tools/dependencies, test isolation,
opt-in, and approval rules. Apply `AGENTS.md` security boundaries; never execute
untrusted PR code, scripts, builds, tests, or installers during review.

Use configured commands/thresholds. Missing tools require a reported gap, not
substitutes. Installing/reconfiguring tools, changing installer policy, weakening
gates, suppressing failures, or lowering thresholds requires explicit owner approval.
For approved dependency installation, use `pnpm install --frozen-lockfile`
and preserve `pnpm-workspace.yaml` installer, override, and minimum-release-age policy.

Before pushing, run:

```bash
mise run validate
```

It stops on the first failure and runs, in order:

1. `mise run format:check`: Tempel-based formatting for supported active first-party files.
2. `mise run typecheck`: TypeScript without emission.
3. `mise run lint`: Tempel-based ESLint checks with zero warnings allowed.
4. `mise run test`: active Vitest/Bats tests for Git capture, shared MCP/tools,
   native model modules, explicit local configuration, review validation and
   orchestration, CLI-to-artifact behavior, unavailable RPC, installed Node/Bun
   packages, quality configuration, and delivery boundaries.
5. `mise run docs`: VitePress build.
6. `mise run commitlint`: Conventional Commit messages in the selected Git range.

Local commit checks default to `origin/main..HEAD`. Set `COMMITLINT_FROM` and
`COMMITLINT_TO` for another approved range; CI supplies the PR or push commit
range. Git hooks remain unconfigured. Formatting/lint scope and exclusions
live in `.prettierignore` and `eslint.config.mjs`; preserve archives, imported
assets, dependency trees, and machine-owned output.

For every change, review the complete diff/status, preserve unrelated work,
check scope, and run `git diff --check` and `git status`. Check affected docs, links, Markdown
headings/references, examples, and commands against implemented behavior.
Report results as required under Completion.

For user documentation, follow `DOCUMENTATION.md`'s engine, navigation,
generated-output, and command rules. Check affected relative links, navigation, headings, and examples
against source. Walk changed instructions from their stated start and report missing
prerequisites/steps. Execute examples only when authorized and safe.

`.github/workflows/ci.yml` runs scaffold validation and builds on a GitHub-hosted
runner with read-only repository permissions and no publication credentials.
It does not enable production reviews, harness benchmarks, or release/docs
publication. Configuration is not execution evidence or proof of runtime delivery.

Active archive tests verify recorded snapshots and approved retained-file
exceptions without executing archived code. Static Docker tests check the
build-context allowlist and scaffold delivery definition, not image behavior
or isolation. Docker build/run checks require their separate approval.

## Engineering documentation

Follow `ARCHITECTURE.md` for the engineering catalog, document contracts and
source-evidence requirements. Before the engineering site is initialized,
instruction-only changes need static route, target and policy-consistency checks;
they do not require creating a site or pretending a site build passed.

Approved engineering-site setup must register its development, build and preview
commands in the existing toolchain and include its production build in the
required validation gate. This requirement does not authorize setup, dependency
installation or script changes as part of an instruction-only task.

After setup, run the configured engineering production build for affected
engineering documentation. Shared documentation tooling changes require both
sites' configured builds. Check navigation, catalog relationships, source links,
page fragments, diagrams, assets and approved local/hosting bases. Keep the two
sites' search, output and generated-state boundaries separate. Missing required
commands or tools are blockers to report, not reasons to substitute a no-op.

Verify important behavior and diagram relationships against actual source and
relevant tests. Check that errors, run/file statuses and CLI exits are mapped
accurately and that implemented, proposed and historical behavior are distinct.
Use synthetic examples and obey existing execution, disclosure and opt-in gates.
Report source checks, each site's build, executed examples, agent walkthroughs
and actual human testing separately. Rendering alone proves neither factual
correctness nor reader understanding.

## Instruction changes

Before mutation, confirm exact-path/diff approval under `AGENTS.md`; protected-rule
changes need separate approval. Preserve safety, owner authority, validation,
and publication requirements. Check phase routes, references, targets, load order,
required closure, cycles, conflicts, duplication, and ambiguity against installed skills.

- No active route may require the removed root `CLAUDE.md`. Leave skills,
  installation locks, and historical installation records untouched during
  instruction-only work. Report historical records as historical; do not run
  synchronization helpers for that work.
- Statically walk both owner-selected locations: clean current checkout and
  approved separate worktree. This does not authorize creating test branches/workspaces.
- Distinguish implemented, planned, and legacy evidence. Confirm no project-owned
  `*.old` files/directories remain and no instruction requires legacy-source
  inspection/reuse. Exclude Git internals, dependency trees, and other worktrees.
  Static checks do not establish live loading or product compatibility.

### Separately approved skill installation or synchronization

Only for that approved scope:

- Verify selected directory/frontmatter names and descriptions, required closure,
  complete support files, legal notices, canonical `.agents/skills/<name>/` paths,
  exclusions, exact source revisions, and adaptations.
- Check portable provenance and absence of secrets or unintended absolute/temporary
  paths. Follow `CONTRIBUTING.md`'s lock ownership; never hand-edit Skills CLI receipts
  or treat legacy receipts as current manager state.
- Verify discovery in the selected contributor environments, not a production
  runtime dependency. Distinguish Pi/OpenCode static discovery from actual loading.
  Selected Claude links must be exactly
  `.claude/skills/<name> -> ../../.agents/skills/<name>`; check runtime discovery
  when available and report unavailable checks.
- Helper path: generate `.agents/ai-assets.lock.json` only through the personal
  `sync-my-skills` approved plan/apply workflow. Check pins, selections, removals,
  adaptations, reviewed instructions, managed files, and projections; run
  `status --root <working-directory>` afterward.
- Direct Skills CLI path: validate approved source revisions, exact commands,
  adaptations, package requirements, and CLI-owned receipts. Do not run helpers
  or modify `.agents/ai-assets.lock.json`.
- Legacy records do not authorize adopting/overwriting instructions. Record
  conflicts, retained assets, rerun requirements, and unverified discovery.

Vitest selects colocated project `*.test.ts` files, not imported skill suites.
Exclude archives, test fixtures, generated output, and dependencies. Inspect those
suites' network effects and repository assumptions before proposing a separate
run. The removed manager suite invoked Skills CLI and asserted upstream docs;
its removal does not authorize replacement personal-manager tests in the ordinary
gate. Report support suites as not run without an approved applicable test plan.

## Limitations

The local gate includes formatting, linting, and commit-message checks.
It still lacks duplication analysis, dependency vulnerability audits, recorded
review-quality evaluation, and Git hooks. Do not claim those passed or add
no-op replacements; additions need a separate reviewed change. No separate docs link checker or usability-test tool is configured.

Passing gates do not establish live model quality, forge publication, production
Action compatibility, or full mixed-SDK acceptance. Local-review loopbacks are
deterministic evidence, not live-provider or production evidence. Preceding-runtime
live-harness and archived results remain legacy evidence. Rendering does not prove
examples, comprehension, usability, services, or production behavior.

## Completion

Report changed paths, separate user- and engineering-documentation impact,
each check as passed/failed/not run/unsupported, failures, unrun reasons, risks,
and remaining owner actions.
Unexecuted checks have not passed. Distinguish static inspection, deterministic
mocks, replay, live behavior, installed-artifact checks, and actual editor/forge
use; also distinguish site builds, executed examples, agent walkthroughs,
and actual user testing. None substitutes for another.

Blocked required checks/docs require a reported gap and explicit owner decision
before claiming completion. Do not replace missing gates with no-ops.
Before pushing or opening a PR, provide this report plus `AGENTS.md`'s branch,
absolute working directory, and separate-worktree status.

Checks do not authorize commits, pushes, publication, merging, or releases.
Follow `AGENTS.md` for authority.
