# Contributing to Redline

## Contribution workflow

1. Confirm the outcome, issue, acceptance criteria, and owner agreement.
2. Establish the task branch and location under `AGENTS.md`; verify ownership before continuing existing work.
3. For code design, edits, tests, or review, follow `coding-with-rules` and affected-language rules. Use `tdd` for implementation and `debloat` to prevent unnecessary complexity.
4. Implement a focused change. Assess user-documentation impact under `DOCUMENTATION.md` and engineering-documentation impact under `ARCHITECTURE.md`. Update affected material together or explain concretely why no update is needed.
5. Self-review implementation changes with `code-review` before delivery.
6. Follow `VALIDATION.md`, report its evidence, and complete the delivery requirements below. One phase does not authorize the next.

## Setup and development

Use Mise for development tools, including Node.js, Bun, Python, uv, and pnpm. Approved setup uses:

```bash
mise trust
mise run deps:sync
```

List tasks with `mise tasks`; prefer `mise run <task>`. Installation does not configure Git hooks. Run required validation before pushing.

Keep pnpm, TypeScript, Node, Bun, Vitest, Bats, and VitePress. Retain `@tempel/vitest`, Vitest 4 with matching V8 coverage, `@tempel/eslint`, `@tempel/prettier`, `@tempel/commitlint`, and project-owned TypeScript configuration. Tool replacements require an accepted design change. Follow `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and `mise.toml`. Preserve dependency age, override, and installer restrictions.

Keep user documentation in `docs/` and engineering documentation in `arch/`.

## Implementation and tests

All code MUST follow [Effect.ts](https://effect.website/) style and use its modules. You MUST report and refactor any nonconforming code encountered. Obtain approval before expanding task scope.

### Implementation and reuse

- Before adding code, an option, or an abstraction, verify it is needed for the approved scope.
- Prefer adequate existing project code, platform features, and maintained modules over custom replacements. Keep solutions proportional to risk.
- Before adopting third-party code, obtain an owner-approved license allowlist if no project list exists. Verify that the license permits the intended use and distribution, and preserve required notices. License approval does not authorize dependency installation.

### Runtime contracts

Runtime contracts are targets, not delivery claims. Interfaces, SDK selection/pins, configuration, compatibility, and migrations need accepted contracts before implementation or installation. Issues and candidate libraries do not authorize them.

```text
CLI / RPC / CI / approved editor
  -> immutable capture
  -> warmup, bounded context and model/tool review
  -> finding and replacement validation
  -> authoritative versioned JSON
  -> rendering or authorized publication
```

All entrypoints share one application/validation pipeline; Docker packages it. Render or publish validated output without rerunning models or reconstructing prose findings.

### Implementation conventions

- Preserve owner-selected reasoning. Changing it for cost, latency, or budgets requires explicit approval.
- Keep review policy independent of SDKs, tools, revision sources, forges, entrypoints, presentation, and storage.
- Inject dependencies. Parse environment and trusted configuration at application boundaries, not through domain `process.env` reads. Derive module layout from accepted contracts.
- Comments explain policy or non-obvious constraints. Refactor code that needs lengthy explanatory comments.
- Version changes to review policy in `prompts/` and update contract tests. Runtime or instruction changes do not authorize broader review criteria.
- State unsupported behavior. Never present plans, mocks, or archives as implemented behavior or active coverage.

### Tests

Every PR adds or updates changed-behavior tests against approved public direct-runtime contracts, not inherited structure. Never weaken, skip, or delete failing tests to get a pass.

Colocate tests with their owning code/configuration, including cross-module tests. Use `<module>.test.ts` for units and `<boundary>.integration.test.ts` for integrations. Keep fixtures/helpers beside tests. Never create separate `test/`, `tests/`, `__tests__/`, or `unit/` trees. Exclude tests and fixtures from production builds, packages, and Docker contexts.

- Vitest units cover parsing, validation, prompts, diff mapping, findings, and output writing.
- Vitest integrations cover delivered runtime, CLI entrypoints, selected SDK/MCP loopbacks, API differences, credentials, bounds, cancellation, cleanup, and separate validated reviews using two real SDK families.
- Colocated Bats tests cover TypeScript CLIs with real bundles, Node/Bun, Action manifests, and validation gates.

Use temporary directories/repositories, never the contributor's checkout. Name network tests clearly. Live models, paid calls, external integrations, and beyond-loopback tests are opt-in; live-model/external tests also require separate approval. Real-repository E2E is manual, opt-in, and never targets production. Use `REDLINE_LIVE_HARNESS_TESTS=1` only while legacy checks remain available; never install retired harnesses as prerequisites.

Claim adapter or initiative completion only with acceptance evidence and separate owner authorization.

## Configuration

Obtain accepted contracts and explicit owner decisions for file shape, flags, environment settings, defaults, capabilities, and public precedence. Do not copy legacy `REDLINE_*`, executor types, or coding-agent configuration.

Allow omitted defaultable groups/fields. Preserve required model settings, unknown-setting rejection, selected credentials, explicit capability failures, and publication separation. Keep private configuration outside reviewed repositories and credentials out of CLI arguments. Never inspect credential files for documentation.

Identify the documented revision. Replace obsolete guidance when replacement behavior is delivered; do not advertise proposed files or flags as available.

## Commits, reviews, and publication

Follow branch/location rules, Conventional Commits, and validation gates. Open an issue-linked PR with relevant documentation, changed-behavior tests, separate user/engineering-documentation assessments, check results, unsupported behavior, and gaps.

Release automation remains parked; restoring it requires separate approval. Keep full-version Action tags immutable, release source identical to reviewed source, and npm/Docker/Action versioning distinct.

Publication, version changes, releases, merges, and deployment require their separate owner authorization. Follow `AGENTS.md` for authority.
