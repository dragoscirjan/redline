# Redline

Initiative 4.0 implementation is in progress under [#234](https://github.com/dragoscirjan/redline/issues/234). Immutable Git capture and context-bundle generation now work. The complete replacement review engine is not implemented.

The local command supports help and status. Review and RPC commands still exit with code `2`. Git capture, bounded MCP/tools, native OpenAI turns, bounded conversations and warmup diagnostics are module APIs, not new CLI commands. Validated findings, review orchestration, review reports and publication remain unimplemented.

## Check the local command

Use the pinned tools and installed dependencies described in [CONTRIBUTING.md](CONTRIBUTING.md). From the approved checkout root:

```sh
mise run build
mise exec -- node bin/redline.mjs status --json
```

The status reports `phase: "scaffold"` and `review: "not-implemented"`. To check the Bun source path:

```sh
mise exec -- env REDLINE_ENV=bun node bin/redline.mjs status --json
```

These checks do not review a repository or contact a model. Do not publish this scaffold as a completed review product.

## Capture a Git change

`src/revision-source/git.ts` captures committed revisions or staged, unstaged and combined working-tree changes without changing the source repository. It writes an authoritative bundle and bounded source snapshot into a new private directory outside that repository. Existing destinations are rejected.

See [capture usage and limits](docs/capture.md). The module does not execute reviewed code, contact a model or produce a clean-review result.

## MCP and captured-source tools

The [bounded MCP module](docs/mcp.md) connects to selected stdio or Streamable HTTP servers and dispatches read-only captured-source tools. It validates discovery, arguments and results, isolates selected credentials, and bounds calls and owned-resource cleanup. Local tools are unsandboxed. Tests use synthetic children and loopback servers; the CLI does not activate this API.

## Native OpenAI turns

The [OpenAI driver module](docs/model-drivers.md) uses the official `openai@7.65.0` SDK for native Chat Completions and Responses. It validates explicit bindings, bounded requests, structured output and tool arguments, preserves native continuation state, and isolates selected credentials. It does not execute tools or run a review. Tests use owned loopback fixtures, including actual installed Node/Bun packages, not live providers.

## Bounded conversations

The [conversation module](docs/conversations.md) owns one direct-SDK/Effect model/tool loop with a shared deadline and explicit call, output-token, serialized-byte and conversation-growth allowances. It preserves native reasoning and continuation, dispatches only trusted tool routes, and returns candidate JSON with usage and required-tool failure metadata. It does not validate findings or activate a review command. Pi Durable remains unimplemented.

## Warmup diagnostics

The [warmup module](docs/warmup.md) separates model claims from observed probes and selected indexing/query evidence, then persists validated, redacted diagnostic JSON. Required failures block the service handoff; optional failures warn. This does not activate CLI reviews or produce validated findings.

## Architecture prototypes

`src/application/composition.ts` declares the shared dependency graph. The Pi Durable executor, Anthropic/Gemini drivers, review policy/validation, authoritative review artifacts/reporting, publication, RPC/editor clients, observability and later native VCS adapters remain source prototypes.

Those prototype bodies fail with `Not implemented`. They do not orchestrate model calls, publish findings, write reports, send telemetry or activate clients. Working capture, MCP, OpenAI driver, conversation and warmup modules remain separate from the unfinished application and CLI integrations.

Established neutral finding, evidence, synthesis and per-file document contracts are reused. Undecided payloads remain named `unknown` types, not invented schemas or proof of authorization. See the [architecture guide](docs/architecture.md) for the file map, intended flow and remaining decisions.

The runtime uses Effect `4.1.5`, MCP SDK `1.32.2`, OpenAI SDK `7.65.0` and Ajv `8.20.0`. The existing Vitest version tests Effects directly, without `@effect/vitest` or a test-framework upgrade.

- [Local command and limits](docs/index.md)
- [Git capture](docs/capture.md)
- [MCP and captured-source tools](docs/mcp.md)
- [Native OpenAI driver module](docs/model-drivers.md)
- [Bounded model/tool conversations](docs/conversations.md)
- [Model-driven warmup diagnostics](docs/warmup.md)
- [Architecture and unfinished work](docs/architecture.md)
- [Contribution rules](CONTRIBUTING.md)
- [Contributor quality checks](docs/quality.md)
- [Validation requirements](VALIDATION.md)

## Historical implementation

`src.pre-v4/` and `archive/pre-v4/` preserve the preceding implementation and its tests for approved reuse. They are not active runtime fallbacks and must not enter the new package.

## Validation

```sh
mise run validate
```

Vitest writes terminal coverage percentages and `coverage/index.html` by default. See [how to read coverage and its limits](docs/index.md#read-test-coverage).

The gate checks formatting, types, lint, active Vitest/Bats tests, the documentation build and commit messages. See the [Tempel-based quality workflow](docs/quality.md) for scope, fixes and commit ranges. Tests exercise real Git capture, unchanged CLI behavior, prototype type/import/failure contracts and offline-installed Node/Bun packages. Archive tests verify recorded identities and approved exceptions without executing archived code. Delivery tests check the Docker allowlist/image definition and restricted scaffold CI. Structural tests are not implementation or compatibility evidence for the prototypes. A controlled-process test checks capture cancellation and scratch/output cleanup on POSIX. MCP tests exercise real children, loopback HTTP/SSE, credential isolation, cancellation and owned-group cleanup. Installed Node/Bun artifacts execute committed, staged, unstaged and combined Git capture, the actual MCP client and both native OpenAI protocols. Git checks use temporary repositories. MCP and OpenAI checks use synthetic children or loopback fixtures. Driver checks cover reasoning, local strict/portable JSON validation, tool round trips, usage on failed turns, credential isolation, byte/timeout bounds, and cancellation. Conversation checks and installed packages exercise real multi-turn SDK/MCP loops, shared bounds, unknown usage and cancellation without paid calls. These checks do not prove complete review-runtime delivery, live integrations, Windows stdio behavior, Docker isolation or review quality. Production review and release automation remain parked.
