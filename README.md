# Redline

Redline reviews immutable Git changes through native model SDKs, MCP and Effect. This checkout now runs local reviews and writes source-validated JSON and Markdown artifacts. It supports OpenAI Chat Completions and Responses through one SDK family.

This revision is unreleased. Production review/release automation remains parked. RPC, publication, other native SDK families, result-cache reuse, independent verification and Pi Durable are not active. Two OpenAI protocols do not establish the initiative's mixed-SDK acceptance requirement.

## Run your first local review

Start with [installation](docs/get-started/index.md), [private model configuration](docs/get-started/configuration.md), then [your first review](docs/get-started/first-review.md) and [the results](docs/guides/results.md). Use `--config <absolute-path>` to select a different trusted file. These guides explain source disclosure, unsandboxed MCP tools, artifact locations, exit codes and limitations.

For container use and its tested Linux amd64 limits, use [Run with Docker](docs/guides/docker.md). Development setup and packaging evidence are separate [contributor documentation](docs/contributing/index.md).

From an approved contributor checkout:

```sh
mise run build
node bin/redline.mjs --help
node bin/redline.mjs status --json
```

The status reports `phase: "local-review"`, `review: "local-git"`, `docker: "local-review-candidate"`, and `publication: "not-implemented"`. These commands do not call a model or read review inputs. Bun can run the packaged TypeScript path with `REDLINE_ENV=bun mise exec -- bun bin/redline.mjs status --json`.

## Understand the runtime

- [Git capture](docs/contributing/capture.md) covers immutable revisions, working-tree modes, eligibility and capture bounds.
- [MCP and captured-source tools](docs/contributing/mcp.md) covers selected connections, permissions, credentials and owned cleanup. Bare local execution is not a sandbox.
- [Native OpenAI drivers](docs/contributing/model-drivers.md) covers reasoning, continuation and native API differences.
- [Bounded conversations](docs/contributing/conversations.md) covers candidate execution and shared model/tool allowances. Candidate JSON is not a validated review.
- [Warmup diagnostics](docs/contributing/warmup.md) distinguishes actual observations from model readiness claims.
- [Local review contract](docs/contributing/design/local-review-contract.md) records the approved configuration, CLI and artifact migration for #262.
- [Architecture and remaining work](docs/contributing/architecture.md) distinguishes implemented local review from later adapters and historical diagrams.

Review policy version 13 retains the preceding review criteria and updates only direct-runtime tool instructions. Findings require changed-line anchors and byte-identical captured-source evidence. Graph identities alone are not source authority. The local integration uses bounded static-head context and configured tools, without a new impact planner.

A completed review can contain findings and a blocked verdict. Missing required coverage is incomplete, not clean. Independent verification remains disabled, and unverified findings do not gain publication authority.

## Validate a change

Use the approved setup in [CONTRIBUTING.md](CONTRIBUTING.md), then run:

```sh
mise run validate
```

The gate checks formatting, types, lint, active Vitest/Bats tests, documentation and commit messages. Tests use temporary repositories, synthetic MCP servers, native SDK loopbacks and offline-installed Node/Bun packages. They do not establish live-provider quality, billing behavior, mixed-SDK acceptance, Docker isolation, forge/editor use, or production automation.

See [VALIDATION.md](VALIDATION.md) and the [quality guide](docs/contributing/quality.md) for scope and reporting. Passing checks does not authorize a commit, publication, merge or release.

## Historical implementation

The preceding runtime is parked under `src.pre-v4/` and `archive/pre-v4/`. Compatible pure review helpers have been adapted into active modules without production imports from those archives. Historical suites are reference material, not active coverage. Do not use the old coding-agent configuration as local-review setup.
