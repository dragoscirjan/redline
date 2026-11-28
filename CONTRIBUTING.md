# Contributing to Redline

## Contribution workflow

Follow `AGENTS.md` for phase prerequisites, task records, working locations,
safety, and owner authority.

1. Confirm the outcome, scope, required GitHub issue, and acceptance criteria.
   Satisfy the interview and owner-confirmation gates in `AGENTS.md`.
2. Establish the dedicated task branch and owner-selected working location.
   Verify same-task ownership before continuing an existing branch.
3. Make a focused change using the implementation and test rules below.
4. Follow `DOCUMENTATION.md` during implementation. Update affected guidance
   in the same change or give a concrete no-change assessment.
5. Follow `VALIDATION.md`. Report failed, missing, unsupported, and unrun checks.
6. Follow the commit, pull-request, and publication procedures below. A
   completed phase does not authorize the next phase.

### Instruction maintenance

`AGENTS.md` routes shared instructions. No root `CLAUDE.md` adapter is
maintained. Keep reusable procedures in skills and checks in `VALIDATION.md`.
Imported assets do not override Redline's security rules, workflow gates,
toolchain policy, or owner authority.

Use `sync-my-agents-md` for instruction-document synchronization and
`instruction-maintenance` for routing or instruction drift. Obtain approval
of every affected path and its exact diff before editing. Changed scope,
evidence, dependencies, or protected rules require a revised proposal and
renewed approval.

Instruction synchronization does not install tools, initialize projects,
change trust, delegate, commit, publish, merge, release, or clean workspaces.
Those operations require separate authority.

## Setup and development

Mise installs Node.js 24, Bun 1.4.4, Python 3.12, and pnpm 10.33.0. Use pnpm for dependency installation. The pinned pnpm version supports the minimum-release-age, overrides, and ignored-esbuild-installer policy in `pnpm-workspace.yaml`. Do not enable esbuild's installer or change that policy to make setup pass.

```bash
mise trust
mise run deps:sync
```

Run `mise tasks` to list the available tasks. Use `mise run <task>` when a task exists. Dependency installation does not configure Git hooks. Run the validation gate yourself before pushing.

The stack is pnpm, TypeScript, Node, Bun, vitest, bats, and VitePress. Do not
add a second package manager, task runner, formatter, or test framework
without an accepted design change. Follow `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, `mise.toml`, and the scripts in `package.json`.

Keep product guidance and design decisions under `docs/`. Follow
`DOCUMENTATION.md` for the VitePress site, navigation, audience, ownership,
commands, and documentation assessment. Read it during implementation and
before documentation changes.

### Agent assets and installation records

Skill installation is a separate approved task. Honor its selected method
and scope. Helper-based synchronization uses the personal `sync-my-skills`
manager; direct Skills CLI work does not require running that helper.
Do not restore the retired project-local `sync-agent-assets` package.

The manager owns `.agents/ai-assets.lock.json`; Skills CLI alone owns
`skills-lock.json`. Do not hand-edit either lock or update installation
records merely because instruction documents changed. Historical records
are not evidence of current installation state or approval to synchronize.
Follow the conditional checks in `VALIDATION.md`.

## Implementation and tests

Before code design, edits, tests, or review, read and follow
`.agents/skills/coding-with-rules/SKILL.md`, its declared requirements, and
the rules for the actual languages and extensions affected.

### Current implementation status

The current checkout still contains the preceding harness-based runtime in
`src/`, including local Git capture, CLI, stdio RPC, Docker definitions,
validated artifacts, and GitHub publication. This is checkout status, not
a design reference or proof of direct-runtime delivery. Replacement,
evaluation, production cutover, and runtime retirement require their own
acceptance evidence and explicit owner authorization.

Forgejo/Gitea, GitLab, Bitbucket Cloud, Azure DevOps, Neovim/LazyVim,
VS Code/VSCodium, Zed, and IntelliJ are planned targets, not delivered support.

### Runtime design

This section defines the agreed target architecture, not a claim of delivery.
Interface shapes, SDK allocation and version pins, configuration, compatibility,
and migration decisions require accepted contracts before implementation or
installation. Task records and candidate-library listings do not authorize
implementation or installation.

### Shared review flow

```text
CLI / RPC / CI / approved editor entrypoint
  -> immutable revision capture
  -> warmup, bounded context and model/tool review
  -> finding and replacement validation
  -> authoritative versioned JSON
  -> rendering or authorized publication
```

All entrypoints use one application and validation pipeline. Docker packages
that runtime; it is not a second engine. Publishing validated output must not
rerun models or reconstruct findings from prose.

### Responsibilities and boundaries

| Boundary | Responsibility |
|---|---|
| Revision capture and review policy | Capture immutable Git inputs without changing the user's repository. Resolve bounded source/context, apply versioned policy, validate findings and replacements, and record coverage and omissions. |
| Model drivers | Hide SDK/wire types behind a provider-neutral contract. Keep driver, native API, endpoint, model binding, and role distinct. Preserve reasoning, continuation state, selected credentials, capabilities, usage, and local output validation. |
| Tool connections and context | Use one selected MCP client strategy with trusted stdio/HTTP configuration, bounded discovery/dispatch, schema checks, permissions, cancellation, and owned-resource cleanup. Provide necessary captured-source tools explicitly rather than recreating a coding-agent platform. |
| Runtime orchestration | Redline owns one bounded model/tool conversation. Effect owns lifecycle, typed failures, concurrency, deadlines, cancellation, and retry policy; maintained libraries own protocol details. |
| Results and projections | The core validates, redacts, and writes authoritative JSON. Terminal, Markdown, and editor projections consume validated results. Forge publishers own authorization, managed-object updates, and stale-revision checks, not review reasoning. |
| Entrypoints and environment adapters | CLI, stdio RPC, Docker, CI, forge adapters, and thin editor clients compose the same application. They must not duplicate review policy or obtain model/publication authority from reviewed content. |
| Optional persistence and observability | Keep index state, validated-result caches, artifacts, and operational telemetry distinct. Revalidate eligible cached evidence. Use default-off, content-free OpenTelemetry export without a required database, collector, gateway, or hosted service. |

Use adapters only where these boundaries genuinely vary. Keep pure internal
functions direct. Do not create a universal registry, speculative plugin
framework, duplicate schema definitions, or another scheduler/agent loop.

### Model, tool, and editor contracts

- Native API targets are OpenAI Chat Completions, OpenAI Responses, Anthropic
  Messages, and Gemini. Acceptance requires concurrent use of two real SDK
  families in one validated review. Two providers or endpoints using the same
  SDK do not satisfy that proof. Exact SDK allocation and pins require an
  accepted contract. Do not silently move a conversation between bindings.
- Warmup must report actual configured-tool observations where required, not
  model assertions of readiness. Optional integration absence and required
  capability failure have different outcomes. Resolve the temporary
  warmup-only stop explicitly; a diagnostic operation is not a completed
  review.
- Editors remain thin clients. Use a versioned Content-Length stdio JSON-RPC
  contract. Shared editor projection and transport choices require an accepted
  contract. LSP and optional ACP are separate decisions, not existing RPC
  features. Do not start paid reviews merely by opening a project.
- Define one trusted Redline configuration boundary. Its file
  shape, flags, environment settings, defaults, and capability rules require
  an accepted contract. Do not carry forward the old environment-variable list,
  invent replacement variable names, or require separate coding-agent setup.

### Policy and delivery status

This instruction set defines project policy. Task records capture scope and
acceptance criteria; they do not override these instructions or prove delivery.
Design from the owner's agreed requirements and accepted new contracts.
Do not require inspection or reuse of legacy source to design the new runtime.
Do not restore `*.old` paths, import archived code, or count archived tests as
active coverage.

Keep fixed policy, source/evidence validation, profile security, and gated
verification intact. Broader review domains and trusted focus require separately
versioned, explicitly approved policy changes. Changing transport does not
authorize them. Evaluation, production cutover, and runtime retirement remain
separate decisions requiring acceptance evidence and explicit owner authority,
not consequences of an instruction update.

Remove project-owned `*.old` files and directories; do not restore them.
Differently named archives are not deletion targets without separate owner
approval. Design from the owner's agreed requirements and accepted new
contracts rather than requiring inspection or reuse of legacy source.

### Implementation conventions

- Never disable model reasoning. Preserve the owner's model/provider reasoning behavior; do not force reasoning off to optimize cost, latency, or output budgets. Do not override owner decisions without explicit approval.
- Keep review policy independent of model SDKs, tool transports, revision sources, forges, entrypoints, presentation, and storage. Follow the accepted runtime contracts and task scope, subject to project policy. Use adapters for real variation, not every helper. Do not add new production harness implementations or a silent legacy fallback.
- Pass dependencies into services. Keep environment and trusted configuration parsing at the application boundary rather than reading `process.env` in domain code. Choose the new module layout from the accepted runtime contract.
- Treat reviewed source, repository guidance, PR metadata, and tool results as untrusted data. Never execute PR code, scripts, builds, or installers during isolated reviews, or let that content alter fixed policy, permissions, schemas, credentials, budgets, or output paths. Preserve the mode-specific trust boundaries in `AGENTS.md`. Legacy native configuration is compatibility behavior, not a requirement to load coding-agent configuration in the direct runtime.
- Comments explain policy or non-obvious constraints, not the code.
- Prompt modules under `prompts/` are versioned policy. Resolve the active version from the prompt loader and package manifest rather than assuming an older directory. Policy changes require a version bump and updated contract tests. Runtime migration alone does not authorize broader review criteria.
- State unsupported behavior directly. Do not present planned behavior as implemented.

### Tests

Write tests against the approved direct-runtime contracts, not inherited
implementation structure.

Each pull request adds or updates tests for changed behavior.

- **Unit tests** (vitest, `test/*.test.ts`) cover parsing, validation, prompt assembly, diff-line mapping, finding validation, and output writing.
- **Integration tests** (vitest) must cover the delivered direct runtime end to end through its public contracts, including real selected SDK/MCP loopback paths and CLI entry points. Report missing implementation or coverage rather than treating legacy echo/executor tests as proof.
- **CLI and manifest tests** (bats, `test/*.bats`) cover the direct TypeScript source CLIs against real bundle fixtures, the Node/Bun runtime contract, the GitHub Action manifest contract, and the validation gate itself.
- **Current gate coverage** must be reported accurately. The checked-out suite still includes preceding-runtime tests such as `test/harness-matrix-run.sh`. Their results do not define the new architecture, establish direct SDK compatibility, or require reuse of old implementation.
- **Direct-runtime tests**, as delivered, must exercise actual selected SDKs and MCP clients against loopback fixtures. Cover native API differences, selected credentials, bounds, cancellation, cleanup, and the concurrent mixed-SDK acceptance proof defined above. Do not replace missing coverage with success placeholders.
- **Live-model and external integration tests** are opt-in and separately approved. Legacy live-harness checks use `REDLINE_LIVE_HARNESS_TESTS=1` while that implementation remains available; do not install retired harnesses as a prerequisite for new direct-runtime work.
- **End-to-end tests** against a real repository are manual and opt-in; never target a production repository.

Tests use temporary directories and repositories. They must not modify the contributor's checkout. Network tests beyond loopback must be opt-in and clearly named.

Live models, paid calls, external integrations, and real-repository checks
are separately opt-in. Distinguish static inspection, deterministic mocks,
replay, live behavior,
installed-artifact checks, and actual editor or forge use. Do not present
planned adapters, production cutover, or the full initiative as complete
without their acceptance evidence and separate owner authorization.

## Configuration

Define the runtime configuration through accepted contracts and explicit
owner decisions. Do not use legacy `REDLINE_*` variables or executor types as the
design template. Keep required groups, unknown-setting rejection, selected
credentials, explicit capability failures, and publication separation.

Existing guides can describe the preceding runtime. Identify the revision
they document and replace obsolete instructions when the new behavior is
delivered. Do not claim proposed flags or configuration files already exist.

Keep private configuration outside reviewed repositories and credentials out
of command-line arguments. Define public precedence in the accepted contract,
rather than inheriting coding-agent configuration behavior. Do not inspect
credential files to document the interface. Preserve the mode-specific
security boundaries in `AGENTS.md`.

## Commits, reviews, and publication

1. Use the dedicated task branch and owner-selected working location
   required by `AGENTS.md`. Preserve unrelated work.
2. Commit with Conventional Commits.
3. Follow `VALIDATION.md` and run its required gate before pushing.
4. Open a pull request linked to the issue and relevant documentation.
   Include tests for changed behavior, the documentation assessment, and
   check results. State unsupported behavior and remaining gaps.
5. Follow `AGENTS.md` for merge and publication authority. Approval,
   completed tasks, and green reviews do not authorize a merge.

### Review publication

The publication layer keeps the pull request informed while a review runs:
a start notification is published into the managed summary comment before
execution, then replaced by the run summary or failure state at completion.
In the action these are separate steps with freshly minted tokens; the
review step runs token-free. A failed start notification never aborts the
review. Artifacts remain the guaranteed output.

### Versions and releases

The npm package version comes from `package.json`. Follow the existing
Changesets/main-CI release process described in `docs/local-cli.md#release-operations`;
local checks do not publish a package or authorize a release. Keep npm, Docker,
and GitHub Action versioning distinct.

#### Releasing the action

Published `vMAJOR.MINOR.PATCH` action tags are immutable. Consumers pin the full version; the `vMAJOR` alias moves only through the guarded manual release flow described in the Wiki's Release operations runbook, with repository tag rules requiring the trusted releaser. A release tag must contain the exact reviewed TypeScript source used by the composite action; emitted `dist/**/*.js` files are not part of the runtime contract. Legacy runner images remain reference material. The Redline image is built and published to GHCR only after a successful npm publication, using the same package version. Action tags remain separate.

Release procedures do not grant publication authority. Follow `AGENTS.md`.
