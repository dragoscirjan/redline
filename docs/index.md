# Check the local implementation

This guide is for developers working on Initiative 4.0. Git capture, bounded MCP/tools, native OpenAI turns, bounded conversations and warmup diagnostics work through module APIs; the complete review engine does not. This page describes the local command, not the previously published package.

## Prerequisites

Use the approved task checkout with the pinned Node, Bun and pnpm tools and locked dependencies already installed. Follow the repository's `CONTRIBUTING.md` for setup and approval requirements. No model credentials or network services are needed for these checks.

## Build and inspect status

From the worktree root, build the Node distribution:

```sh
mise run build
```

The build generates compiled files in `dist/`. Then inspect the local command:

```sh
mise exec -- node bin/redline.mjs --help
mise exec -- node bin/redline.mjs status --json
```

Help identifies review execution as unavailable. The JSON status includes `phase: "scaffold"`, `review: "not-implemented"`, and `publication: "not-implemented"`.

To use Bun's TypeScript path through the same launcher:

```sh
mise exec -- env REDLINE_ENV=bun node bin/redline.mjs status --json
```

Bun reports the same scaffold capabilities. Neither status command contacts a model, discovers MCP tools, reads review inputs or creates review artifacts. For working module APIs, see [Git capture](./capture.md), [bounded MCP/tools](./mcp.md), [native OpenAI turns](./model-drivers.md), [bounded conversations](./conversations.md), and [warmup diagnostics](./warmup.md). The `mcp` and `modelRuntime` status fields still describe unavailable application/CLI integration, not those module APIs.

## Recognize unavailable operations

```sh
mise exec -- node bin/redline.mjs review
mise exec -- node bin/redline.mjs rpc
```

Each command prints an unavailable diagnostic and exits with code `2`. This is intentional. There is no hidden fallback to the historical implementation and no clean-review result. The `redline-review` executable also rejects review execution.

The disconnected Effect application prototype declares `review(request)` and a normal dependency layer. Its body fails with `Not implemented` until review execution is implemented. This placeholder is not a domain error contract. The proposed structure is described in the [architecture guide](./architecture.md).

## Validate a change

```sh
mise run validate
```

The gate runs type checking, active Vitest/Bats tests and this site's build. Package tests stage and compile files in temporary directories, pack production dependencies locally, and install with network access disabled and scripts ignored. They check Node and Bun, including real installed-module Git capture, the unfinished review method and archive exclusion. Capture integration tests also exercise immutable snapshots, bounds, trusted-base eligibility, cancellation and cleanup. MCP tests use real stdio children and loopback HTTP/SSE servers; installed Node/Bun artifacts execute the bounded client and multi-turn native model/MCP conversations. Conversation tests check candidate JSON, shared bounds, usage and cancellation, not validated findings. These are not live external integration tests.

The suite also verifies the archive manifest and its approved exceptions, Docker context/image definitions, and the scaffold-only CI definition. See [archive identities and delivery checks](./architecture.md#archive-identities-and-exceptions). These are static checks, not a Docker smoke test or evidence that GitHub Actions has run.

Historical tests are not part of the active suite. Passing these checks is not proof of review correctness or live model support.

## Read test coverage

From the approved, trusted checkout root, run the normal test task:

```sh
mise run test
```

Every Vitest run enables V8 coverage. Successful runs show statement, branch, function and line percentages in the terminal for active `src/**/*.ts` files, including files that the selected tests never import. Open `coverage/index.html` in a browser to inspect uncovered lines. The report directory is Git-ignored. No percentage threshold changes the test exit status.

Tests are colocated with their owning code or configuration. Archives, generated output, colocated test files and `*.fixture.*` helpers are outside the measured source set. Bats checks and separate Node/Bun subprocesses are not included in these percentages. Prototype coverage does not establish implemented review behavior.

Focused Vitest runs also replace `coverage/`. Their reports describe only that selected run, not the full suite. Run `mise run test` again to regenerate the full-suite report.

## Recover from setup failures

If the launcher reports a missing compiled entrypoint, run `mise run build` before using Node. If a pinned tool or dependency is missing, follow the contribution setup procedure; do not switch package managers or bypass the dependency policy.

For architecture and the next implementation boundaries, read [what remains unfinished](./architecture.md#unfinished-bodies).
