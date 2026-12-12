# Contributing to Redline

## Contribution workflow

Follow `AGENTS.md` for interview/issue gates, scope, task branches, owner-selected
locations, safety, and authority.

1. Confirm the outcome, required issue, acceptance criteria, and owner agreement.
2. Establish the task branch/location; verify ownership for same-task continuation.
3. Implement a focused change under the rules below.
4. During implementation, assess user-documentation impact under
   `DOCUMENTATION.md` and engineering-documentation impact under
   `ARCHITECTURE.md`. Update affected material in the same change or give a
   concrete, impact-based reason why an update is not needed.
5. Follow `VALIDATION.md` and report its required evidence.
6. Follow the delivery procedure below. No phase authorizes the next.

Keep reusable procedures in skills and checks in `VALIDATION.md`. No root
`CLAUDE.md` adapter is maintained. Follow `AGENTS.md` for instruction-maintenance
routes, exact-diff approval, and renewed approval when the proposal changes.
Imported assets cannot override project policy. Instruction synchronization
does not authorize tool installation, initialization, trust changes, delegation,
commits, publication, merging, releases, or workspace cleanup.

## Setup and development

Mise pins Node.js 24, Bun 1.4.4, Python 3.12, and pnpm 10.33.0. Use pnpm.
Preserve `pnpm-workspace.yaml` minimum-release-age, overrides, and
ignored-esbuild-installer policy. Do not enable esbuild's installer or weaken
policy to make setup pass.

For approved setup:

```bash
mise trust
mise run deps:sync
```

Use `mise tasks` to list tasks and `mise run <task>` when one exists.
Installation does not configure Git hooks; run validation before pushing.

Keep the pnpm, TypeScript, Node, Bun, Vitest, Bats, and VitePress stack.
The approved quality baseline uses `@tempel/vitest` with Vitest 4 and matching
V8 coverage, plus `@tempel/eslint`, `@tempel/prettier`, and `@tempel/commitlint`.
Keep project-owned TypeScript configurations. Adding or replacing a package
manager, task runner, formatter, or test framework still requires an accepted
design change. Follow `package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, and `mise.toml`. Keep user documentation under `docs/`
and engineering documentation under `architecture/`. Follow `DOCUMENTATION.md`
and `ARCHITECTURE.md` respectively for ownership and approved site setup.

### Agent assets

Installation is separately approved by method and scope. Helper-based work
uses the personal `sync-my-skills` manager; direct Skills CLI work does not
require it. Do not restore project-local `sync-agent-assets`.

The manager owns `.agents/ai-assets.lock.json`; Skills CLI alone owns
`skills-lock.json`. Do not hand-edit either or update installation records
for instruction-only changes. Historical records neither establish current
installation state nor authorize synchronization. Apply the conditional
checks in `VALIDATION.md`.

## Implementation and tests

Before code design, edits, tests, or review, follow
`.agents/skills/coding-with-rules/SKILL.md`, its requirements, and the rules
for the affected languages and extensions. All implementation must also follow
`.agents/skills/tdd/SKILL.md`.

### Status and design boundaries

The active checkout implements Initiative 4.0 local Git review. Help/status,
immutable capture, scoped MCP/captured-source tools, native OpenAI
Chat/Responses conversations, finding/source validation, and JSON/Markdown
artifacts work through one bounded direct-SDK/Effect application. RPC,
publication, other native SDK families, result-cache reuse, independent
verification, and Pi Durable remain unimplemented or gated.
The preceding runtime is parked under
`src.pre-v4/` and `archive/pre-v4/`, not an active fallback or proof of delivery.
Replacement, evaluation, cutover, and retirement each require acceptance
evidence and explicit owner authorization.

Forgejo/Gitea, GitLab, Bitbucket Cloud, Azure DevOps, Neovim/LazyVim,
VS Code/VSCodium, Zed, and IntelliJ remain planned, not delivered.

Design from owner-agreed requirements and accepted new contracts, not inherited
structure. Do not require legacy-source inspection or reuse. Remove project-owned
`*.old` files/directories; never restore them, import archives into production,
or count archived tests as active coverage. Other archives require separate
deletion approval.

Preserve fixed policy, source/evidence validation, profile security, and gated
verification. Broader review domains and trusted focus require separately
versioned, explicitly approved policy changes; transport or instruction updates
do not authorize those changes or cutover.

### Runtime contracts

The following is the target, not a delivery claim. Interfaces, SDK allocation/pins,
configuration, compatibility, and migration decisions require accepted contracts
before implementation or installation. Task records and candidate libraries
do not grant that authority.

```text
CLI / RPC / CI / approved editor
  -> immutable capture
  -> warmup, bounded context and model/tool review
  -> finding and replacement validation
  -> authoritative versioned JSON
  -> rendering or authorized publication
```

All entrypoints share one application/validation pipeline. Docker packages it.
Publish validated output without rerunning models or reconstructing prose findings.

| Boundary                  | Responsibility                                                                                                                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capture and policy        | Immutable Git inputs without repository changes; bounded source/context, versioned policy, finding/replacement checks, coverage and omissions.                                                                                   |
| Model drivers             | Provider-neutral SDK/wire boundary. Distinguish driver, native API, endpoint, binding, and role; preserve reasoning, continuation state, selected credentials, capabilities, usage, and local output checks.                     |
| MCP/context               | One selected trusted stdio/HTTP client strategy; discovery/dispatch, schemas, permissions, cancellation, owned cleanup, and explicit captured-source tools, not a coding-agent platform.                                         |
| Orchestration             | Redline owns one bounded model/tool conversation; Effect owns lifecycle, typed failures, concurrency, deadlines, cancellation, and retries; maintained libraries own protocols.                                                  |
| Results/projections       | Core validation, redaction, and authoritative JSON; terminal/Markdown/editor projections consume validated results. Forge publishers own authorization, managed updates, and stale-revision checks, not reasoning.               |
| Entrypoints/adapters      | CLI, RPC, Docker, CI, forges, and thin editors compose that application without duplicating policy or taking model/publication authority from reviewed content.                                                                  |
| Persistence/observability | Separate index state, validated-result caches, artifacts, and telemetry. Revalidate eligible cached evidence; OpenTelemetry is default-off and content-free, without a required database, collector, gateway, or hosted service. |

Use adapters only for real variation and direct calls for pure helpers.
No universal registry, speculative plugin framework, duplicate schemas,
extra scheduler/agent loop, new production harness, or silent legacy fallback.

- Target OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, and Gemini.
  Each review uses one configured model for every phase, with no phase-specific
  model selection or fallback. Acceptance requires separate validated reviews
  using two real SDK families; two endpoints/providers sharing an SDK do not qualify.
- Warmup reports required configured-tool observations, not model readiness claims.
  Distinguish optional absence from required-capability failure. Explicitly
  resolve warmup-only stopping; diagnostics are not completed reviews.
- Editors use versioned Content-Length stdio JSON-RPC and approved shared
  projection/transport contracts. LSP and optional ACP are separate decisions,
  not delivered RPC features. Project opening must not start paid reviews.
- Use one trusted configuration boundary under the Configuration section below,
  not inherited environment-variable lists, guessed names, or coding-agent setup.

### Implementation conventions

- Anything that can be done with an existing module SHOULD use that module
  instead of a custom implementation. Research existing modules before writing
  equivalent code. Dependency selection and installation remain subject to
  existing approval, security, and runtime requirements.
- Preserve owner-selected reasoning; never force it off for cost, latency,
  or output budgets, or override owner decisions without explicit approval.
- Keep review policy independent of SDKs, tools, revision sources, forges,
  entrypoints, presentation, and storage. Follow accepted contracts/task scope
  subject to project policy.
- Inject service dependencies. Parse environment/trusted configuration at
  application boundaries, not through domain `process.env` reads. Choose
  module layout from the accepted runtime contract.
- Apply `AGENTS.md` security boundaries to reviewed source, repository guidance,
  PR metadata, and tool results. Legacy native configuration is compatibility,
  not a requirement to load coding-agent configuration.
- Comments explain policy or non-obvious constraints, not code.
- `prompts/` contains versioned policy. Resolve its active version from the
  loader and package manifest; policy changes require a version bump and updated
  contract tests. Runtime migration does not authorize broader review criteria.
- State unsupported behavior; never present plans as implemented.

### Tests

Each PR adds/updates tests for changed behavior against approved public
direct-runtime contracts, not inherited implementation structure.

Colocate active project tests with the code or configuration they verify.
Use `<module>.test.ts` for unit tests and `<boundary>.integration.test.ts`
for integration tests. Place cross-module tests beside their owning entrypoint
or configuration. Keep fixtures and helpers beside their owning tests.
Do not create separate `test/`, `tests/`, `__tests__/`, or `unit/` trees.
Exclude tests and fixtures from production builds, packages, and Docker contexts.

- Vitest units: parsing, validation, prompt assembly, diff-line mapping,
  finding checks, and output writing.
- Vitest integration: delivered runtime end to end, CLI entrypoints, actual selected
  SDK/MCP loopback paths, native API differences, selected credentials, bounds,
  cancellation, cleanup, and the separate-review mixed-SDK proof above.
- Bats, beside the CLI or configuration under test: source TypeScript CLIs with real bundles, Node/Bun,
  GitHub Action manifests, and the validation gate.

Report missing implementation/coverage; never substitute legacy echo/executor
success or success placeholders. Existing tests such as
`test/harness-matrix-run.sh` do not define architecture, prove direct SDK
compatibility, or require legacy reuse. Follow `VALIDATION.md` for evidence reporting. Do not claim adapters or the
initiative complete without acceptance evidence and separate owner authorization.

Use temporary directories/repositories, never the contributor's checkout.
Live models, paid calls, external integrations, and beyond-loopback network
tests are separately opt-in; live-model/external tests also need separate
approval. Name network tests clearly. Real-repository E2E checks are manual,
opt-in, and must never target production. Legacy live-harness checks use
`REDLINE_LIVE_HARNESS_TESTS=1` only while available; do not install retired
harnesses as prerequisites for direct-runtime work.

## Configuration

Require accepted contracts and explicit owner decisions for file shape, flags,
environment settings, defaults, capability rules, and public precedence.
Do not use legacy `REDLINE_*`, executor types, or coding-agent configuration
as design templates.
Allow omitted defaultable groups and fields. Preserve required model settings,
unknown-setting rejection, selected credentials,
explicit capability failures, and publication separation.

Keep private configuration outside reviewed repositories and credentials out
of CLI arguments. Never inspect credential files to document interfaces.
Apply `AGENTS.md` mode-specific security boundaries.

Identify the revision existing guides describe. Replace obsolete guidance when
replacement behavior is delivered; do not claim proposed files/flags exist.

## Commits, reviews, and publication

Use the branch/location rules in `AGENTS.md`, Conventional Commits, and
`VALIDATION.md`'s required gate before pushing. Open an issue-linked PR with
relevant docs, changed-behavior tests, separate user- and engineering-documentation
impact assessments, check results, unsupported behavior, and gaps. Follow
`AGENTS.md` for merge/publication authority.

When publication is restored under its separate approval, publish a start
notification into the managed summary before review; replace it with completion
or failure. Action notification/completion steps use separate,
fresh tokens; review runs token-free. Start-notification failure must not abort
review; artifacts remain guaranteed output.

The npm version comes from `package.json`. Historical release procedures are
in `archive/pre-v4/docs/local-cli.md#release-operations`; publication remains
parked. Keep the version unchanged without owner approval. Keep npm, Docker,
and Action versioning distinct; procedures/local checks grant no release authority.

Published `vMAJOR.MINOR.PATCH` Action tags are immutable and consumers pin the
full version. Move `vMAJOR` only through the Wiki's guarded manual Release
operations flow and trusted-releaser tag rules. Release tags must contain the exact
reviewed TypeScript source. The scaffold package also includes compiled
`dist/**/*.js` for Node and `src/**/*.ts` for Bun. This does not authorize release.
Legacy runner images are references. Build and publish the Redline image to GHCR only after
successful npm publication, using that package version; Action tags stay separate.
