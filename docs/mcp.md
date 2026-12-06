# Use bounded MCP and captured-source tools

The owner accepted this scoped contract for [#242](https://github.com/dragoscirjan/redline/issues/242). It resolves the MCP prerequisite only. The broader [runtime comparison](./runtime-contracts.md) remains a draft.

`src/mcp/client.ts` implements connections and discovery through `@modelcontextprotocol/sdk` `1.32.2`. `src/mcp/tools.ts` dispatches selected MCP tools and read-only captured-source tools. Zod `4.6.7` validates schemas, arguments and structured results through the shared bounded JSON Schema adapter. Wire schemas remain JSON Schema 2020-12. Unsupported keywords still fail before dispatch; defaults are annotations, not inserted values. Required fields, unknown-property rejection, JSON structural enum/const equality and Unicode string lengths retain their existing semantics. These are module APIs, not stable package exports or new CLI commands.

The [local review CLI](./index.md) now selects configured MCP connections and captured-source tools through the shared application. Its status reports `mcp: "configured-local"`. The [conversation module](./conversations.md) composes native turns and these tools with a shared run allowance; [warmup](./warmup.md) validates diagnostic observations. Local application composition supplies immutable byte fingerprints before captured-source tool export. RPC and publication remain unfinished. This module does not select a model runtime, make paid calls, or produce a validated review.

## Approve access before connecting

::: danger Tools are not a sandbox
A local MCP process or remote server can execute commands and access files and networks according to its own permissions. Redline does not sandbox it. A `docker` profile label does not create a container. An approved Docker container is a separate boundary and does not protect against a hostile host or kernel.
:::

Trusted application code must select the connection, executable, arguments, working directory, endpoint, credentials, profile and permissions. Reviewed files, repository instructions, model output and server metadata cannot select them. Never launch contributed scripts, package managers or installers as an implicit discovery step.

Only pass credentials selected for that connection. Do not pass publication credentials. Keep private configuration outside reviewed repositories. Source disclosure to configured MCPs is separate from model, publication and telemetry consent.

Before connecting, callers must display `client.securityWarnings()` prominently. The warning is available immediately after construction, in every profile. The method does not write to stdout or stderr, so future RPC callers can render it without corrupting framing.

## Connect from trusted application code

Use the pinned tools and locked dependencies described in `CONTRIBUTING.md`. In a development checkout, import the source modules by relative path. The following function accepts configuration that the caller has already selected from a trusted source:

```ts
import { Effect } from "effect";
import { McpClient, type McpServerConfiguration } from "./src/mcp/client.ts";

export function inspectTools(configuration: McpServerConfiguration, warn: (message: string) => void) {
  const client = new McpClient({ profile: "local" });
  for (const message of client.securityWarnings()) warn(message);
  return Effect.scoped(
    Effect.gen(function* () {
      const session = yield* client.connect(configuration);
      const tools = yield* client.listTools(session);
      return {
        tools,
        warnings: client.securityWarnings(),
        observations: client.observations(),
      };
    }),
  );
}
```

Run the returned Effect through the caller's approved application boundary. The scope closes the connection on success, failure or interruption. A session cannot be used after its scope closes. Do not persist or expose session objects to models.

Every connection requires these fields:

| Field       | Meaning                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `id`        | Unique connection ID, at most 128 ASCII letters, digits, underscores, periods or hyphens.           |
| `required`  | Whether connection or capability failure must block review completion.                              |
| `tools`     | Explicit `{ name, readOnly }` selections. `readOnly` is a trusted assertion, not an MCP annotation. |
| `transport` | One of the two complete records below. Unknown fields are rejected.                                 |

For stdio, `transport` requires `kind: 'stdio'`, an absolute `executable`, an `args` string array, an absolute `cwd`, an `environment` string map and a separate `credentials` string map. The maps must not overlap. No host environment is inherited. Do not put secrets in `args` or `environment`.

The SDK's standard stdio helper merges default host variables. Redline therefore uses a narrow owned-process transport with SDK framing and the same SDK protocol client. It uses argument arrays, no shell, and a new POSIX process group. Cleanup sends TERM followed by KILL to that owned group, including descendants that remain in that group. Windows stdio fails explicitly until process-tree cleanup has its own implementation and evidence.

For HTTP, `transport` requires `kind: 'http'`, a complete trusted `url`, a nonsecret `headers` string map and a separate `credentials` header map. Put authorization and API keys only in `credentials`. URL userinfo, fragments, reserved protocol headers, duplicate headers and redirects are rejected. Explicit private or loopback endpoints are permitted. Credential-bearing connections require HTTPS unless the URL is loopback (`localhost`, IPv4 `127.0.0.0/8`, or IPv6 `::1`). This rule also applies to private LAN endpoints. Explicit unauthenticated HTTP remains available. The API does not discover endpoints, perform browser OAuth, or fall back to legacy SSE transport. Streamable HTTP's SSE responses are supported.

On normal scope exit, a stateful HTTP connection attempts `DELETE` for its negotiated session at the selected endpoint, using only that connection's credentials. A `405` response means the server does not support explicit termination and is accepted. Other failures or a stalled response fail cleanup, but local resources still close. The request is bounded by the remaining runtime, one sixth of its configured lifetime, and a 1,000 ms ceiling. Cancellation and expired lifetimes abort local work immediately instead of starting a session-termination request; the remote server may then retain its session until expiry.

Profiles are `local`, `docker` and `untrusted-ci`. Local and Docker callers can select extra trusted MCPs without a universal tool-name allowlist. CI callers must inject isolated configuration, not load local configuration. Every CI-selected tool must carry trusted `readOnly: true`. Server-provided read-only hints do not grant permission.

## Discover and call tools

`listTools(session)` follows pagination and returns only selected tools. It validates all discovered definitions before making the catalog available. Duplicate names within one connection, repeated cursors, missing selected tools, invalid schemas and unsupported task-required tools fail discovery. There is no partial successful catalog. Routing names and connection IDs remain unchanged. If credential redaction would alter either identifier, catalog reads fail with `routing-collision` rather than returning an uncallable ID or exposing the credential. Later credential registration can also invalidate an earlier cached catalog.

`callTool(session, { name, arguments })` requires successful discovery and an explicitly selected tool. It validates arguments before sending them. Successful structured output must match `outputSchema` when supplied. Tool-reported errors return `status: 'tool-error'`; protocol, validation, timeout and transport errors fail the Effect with a sanitized `McpFailure`. Errors never retain raw SDK messages. Once an external operation acquires a slot, validation, protocol, timeout or transport failure closes that connection. Busy rejections do not cancel the in-flight call. A tool-reported error alone does not close the connection.

Discovery and successful calls are different observations. `observations()` records stage and outcome, not request or result content. `readiness()` reports optional failures as connection-ID warnings and required failures as `requiredCapabilityFailure`. A false failure flag does not prove that warmup, every required capability, or a review has completed. Callers must account for every configured connection and surface warnings. `isRequired(session)` reads trusted connection metadata without a network call or credential disclosure. Warmup uses it to discover required connections while leaving unused optional sessions untouched. No optional failure can be relabeled a complete clean review by this module.

Credentials are isolated per connection and redacted from returned catalogs, result strings and property names. HTTP-normalized credential values, selected bearer-token payloads and JSON-escaped credential spellings are also redacted. Redaction runs once and checks output bounds. If distinct property names would become the same redacted key, it fails with `redaction-collision` instead of dropping a field. `redacted: true` means returned content differs from the original result. Returned tool data remains untrusted. Redaction is not a public-secret finding validator.

The supported schema subset uses JSON Schema 2020-12 objects. It permits types, property/required/additional-property constraints, item and length bounds, numeric bounds, enums, constants and descriptive fields. References, `$id`, `$defs`, regexes, formats, combinators and executable extensions are rejected. No remote schema fetch occurs. Schema depth is at most 16; JSON depth is at most 32. Shared acyclic values are allowed; actual cycles fail before serialization. Sparse arrays are rejected before serialization. Byte limits use the actual UTF-8 JSON size rather than an upper-bound estimate. This restriction is deliberate, not full MCP schema compatibility.

## Dispatch captured-source requests

Pass a `CapturedRevision` from [Git capture](./capture.md), the same `McpClient`, and a trusted map of connection IDs to acquired sessions into `ToolDispatcher.call(request, context)`.

External requests use `{ kind: 'mcp', connectionId, name, arguments }`. Connection ID and tool name stay separate, so identical names across servers do not collide. Captured requests use `{ kind: 'capture', name, arguments }` with one of these argument records:

| Name         | Arguments                                              | Result                                                                                                            |
| ------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `list_files` | `{ prefix: string, limit: number }`                    | Sorted capture-relative paths, omitted count, inert entries and capture coverage. Use `prefix: ''` for all paths. |
| `read_file`  | `{ path: string, startLine: number, endLine: number }` | Up to 1,000 head-source lines with their original line endings. Line numbers start at 1.                          |
| `search`     | `{ query: string, limit: number }`                     | Literal, single-line text search with paths, line numbers and unchanged matching lines.                           |
| `read_diff`  | `{ fileId: string }`                                   | The changed-file patch selected through the authoritative version-2 manifest. IDs are six decimal digits.         |

List and search limits are 1 through 1,000. Search queries are 1 through 256 characters. Binary, invalid-UTF-8 and oversized search files are omitted explicitly. Match caps and capture omissions set `complete: false`; they are not evidence of a complete clean review. Direct oversized or invalid reads fail. A missing captured file returns the safe `source-missing` code; access failures return `access-denied`, without OS error paths or messages. Reads reject traversal, symlink files, symlink directories and nonregular files. File walks stop after 20,000 entries or directory depth 32.

All operations read the captured source or bundle, never `repositoryDirectory` or the live checkout. Reads preserve source bytes, including a leading UTF-8 BOM, before selected-credential redaction. Base-tree enumeration, arbitrary shell, regex search, writes, session-history queries, codemode, plugins and installers are deliberately absent. Future finding validation must still resolve authoritative evidence from the capture.

## Bound the runtime

`new McpClient({ profile, limits })` creates one shared MCP allowance. Omitted limits use these ceilings. Overrides must be positive safe integers no higher than the ceiling; unknown keys fail.

| Limit                                            | Ceiling                                     |
| ------------------------------------------------ | ------------------------------------------- |
| Connections / discovered tools                   | 8 / 256 total                               |
| Discovery pages                                  | 32 per connection                           |
| Schema / argument bytes                          | 65,536 each                                 |
| Message or HTTP stream / aggregate catalog bytes | 1,048,576 / 4,194,304                       |
| Concurrent operations / total attempts           | 4 / 100                                     |
| Aggregate external MCP I/O bytes                 | 16,777,216                                  |
| Connect / operation timeout                      | 10,000 / 30,000 ms                          |
| Runtime lifetime                                 | 120,000 ms, including reserved cleanup time |

Attempts count acquisition, each discovery page, and external or captured-tool calls. One connection accepts one operation at a time; up to four connections or captured operations share the allowance. Busy calls fail immediately, without queues or automatic retries. Rejected connection admission does not reserve its ID or register its credentials. Discovery is immutable for a session; cached catalogs do not rediscover tools.

The runtime lifetime starts when the client is constructed and does not reset between connections. Idle sessions close at its deadline. External MCP stdout, discarded stderr and HTTP bodies share aggregate transport accounting. Local captured-source scans and results do not consume that pool. Captured tools still enforce per-file and per-result bytes, inventory bounds, attempts, cancellation and deadlines. The review application also charges their returned envelopes to its run-wide request/response budgets. The module's `usage().bytes` counts external transport bytes, not local capture reads. Wire bounds apply before SDK parsing. Stdio message limits apply per newline-delimited frame, not per stdout chunk. The connect deadline covers the complete HTTP handshake, including the initialized notification. Completed operations clear their timers and detach cancellation listeners. Entire HTTP streams are bounded, even if each SSE event is small. Finalized sessions clear owned timers and close their transports. Cleanup failures fail the scope rather than silently pass.

The review's captured-tool descriptions include runtime constraints such as the 1,000-line read limit and six-digit diff IDs. Repeated local searches no longer exhaust a fixed aggregate capture-read byte allowance or disable later reads, lists and diff reads. Individual oversized sources or results still fail their own bounds. A review that exceeds the client's lifetime can still lose tool access before its overall run deadline. Neither correction nor retry resets attempt, lifetime or run allowances. Reports identify failures through the tool diagnostic rather than only `conversation-tool`.

This MCP allowance remains independent of `src/application/budget.ts`. The [conversation module](./conversations.md#budget-semantics) now charges model/dispatcher attempts and serialized module data to an injected `RunBudget`. Connection/discovery traffic retains this MCP allowance; those byte counters are not part of the conversation envelope totals. Complete application integration must preserve the original deadline and account for every review stage without refreshing allowances. No retry scheduler is added here.

## Verify the module

Successful runs generate [terminal and HTML coverage reports](./index.md#read-test-coverage) for all active source files, including untested files. Focused runs replace the previous report; they do not measure the full suite.

From the approved checkout, run the focused unit suites:

```sh
mise exec -- pnpm exec vitest run src/mcp \
  --exclude '**/*.integration.test.ts'
```

Each suite directly tests the named module's exported API. Only external SDK, filesystem, process/signal and fetch boundaries are doubled. Redline classes remain real. These cases do not acquire subprocesses, sockets or on-disk files.

| Module               | Focused unit suite                | Scope                                                                                                                   |
| -------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `contracts.ts`       | `src/mcp/contracts.test.ts`       | Input guards, trusted configuration, shared accounting, deadlines and redaction.                                        |
| `schema.ts`          | `src/mcp/schema.test.ts`          | JSON bytes/depth/cycles and supported/rejected schema constraints.                                                      |
| `client.ts`          | `src/mcp/client.test.ts`          | Session ownership, discovery, calls, failures, observations and cleanup through an SDK double.                          |
| `tools.ts`           | `src/mcp/tools.test.ts`           | Dispatch validation and connection/capture routing, with real Redline collaborators.                                    |
| `captured-source.ts` | `src/mcp/captured-source.test.ts` | Reads, search, listing, manifests, mutation/cancellation and handle cleanup through an in-memory filesystem.            |
| `transports.ts`      | `src/mcp/transports.test.ts`      | Framing, explicit process settings, signals, bounded streams, redirects and cancellation through process/fetch doubles. |

Run the real-resource integration and installed-package fixtures separately:

```sh
mise exec -- pnpm exec vitest run src/mcp/client.integration.test.ts src/mcp/captured-source.integration.test.ts package.integration.test.ts
```

These tests use synthetic real stdio children, loopback Streamable HTTP JSON/SSE servers, temporary captures, and offline-installed Node/Bun artifacts. They check pagination, collisions, permissions, schemas, results/errors, bytes, timeouts, cancellation, credential isolation, owned descendants and preservation of an unrelated fixture process. Installed artifacts execute the actual stdio and Streamable HTTP JSON/SSE clients under both Node and Bun, not imports alone. The synthetic HTTP servers run in Vitest's Node process.

### Public behavior coverage

The focused unit suites cover the six exported MCP module APIs. Real-resource acceptance uses the owner-approved `McpClient`, `ToolDispatcher` and installed-package boundaries. The table maps implemented public operations to retained contract/integration tests; it is separate from the unit inventory above. It is not a numeric line-coverage claim.

| Operation or contract            | Evidence                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `McpClient.connect`              | `src/mcp/client.integration.test.ts` rejects malformed configuration, profiles, permissions, headers, credential collisions and cycles before I/O. Real children and HTTP servers verify connection, selected environments, isolated credentials and scope cleanup.                                                                                                                                                    |
| `listTools`                      | Stdio and HTTP tests cover pagination, cursor cycles, collisions, selection, qualified names, required tools, schema dialects, task-required tools and catalog bounds. Cached catalogs remain defensive and do not repeat discovery attempts.                                                                                                                                                                          |
| `callTool`                       | Real transport tests cover supported schema constraints, invalid/over-deep arguments, missing/malformed/deep results, structured output, tool errors and recovery.                                                                                                                                                                                                                                                     |
| Redaction                        | Public call tests cover bearer payloads, JSON-escaped credentials, structured keys and captured-source results. Regression tests also retain one-pass replacement and output bounds.                                                                                                                                                                                                                                   |
| Session ownership and dispatch   | Forged, foreign and finalized sessions fail. `ToolDispatcher` routes identical tool names by separately supplied connection IDs, without inspecting the live repository.                                                                                                                                                                                                                                               |
| Observations, warnings and usage | Tests check warnings before connecting, defensive observations, optional failures, required-capability failures, and shared attempt, connection, byte and concurrency limits.                                                                                                                                                                                                                                          |
| Cancellation and cleanup         | Tests also bound the initialized HTTP notification and stateful-session `DELETE`, including unsupported, failed and stalled termination. Tests interrupt connection, discovery, active stdio/HTTP calls and captured reads. Real children verify idle deadlines, descendants, TERM/KILL escalation and preservation of an unrelated fixture process. Cooperative HTTP fixtures observe cancellation of in-flight work. |
| `list_files`                     | `src/mcp/captured-source.integration.test.ts` checks sorting, prefixes, caps, inert entries, capture omissions, symlink roots, directory depth and total-entry limits.                                                                                                                                                                                                                                                 |
| `read_file`                      | Dispatcher tests check exact UTF-8/CRLF text, line ranges, empty files, EOF, nonregular files, traversal, symlinks, byte limits and cancellation.                                                                                                                                                                                                                                                                      |
| `search`                         | Dispatcher tests check literal queries, Unicode line numbers, caps, invalid queries, binary/non-UTF-8/oversized omissions and incomplete capture coverage.                                                                                                                                                                                                                                                             |
| `read_diff`                      | Dispatcher tests check real Git-capture patches, live-checkout independence, malformed/versioned manifests, duplicate IDs, escaping paths and bundle symlinks.                                                                                                                                                                                                                                                         |
| Installed distribution           | `package.integration.test.ts` checks shipped source/compiled modules and real stdio plus HTTP JSON/SSE calls under Node and Bun after an offline install.                                                                                                                                                                                                                                                              |

Existing behaviors receive retrospective characterization tests. The bearer-payload, HTTP-normalization, JSON-escaped-credential and shared-acyclic-value fixes each started with a failing public regression. The focused transport unit suite also exposed a closed-before-start lifecycle defect. Its regression failed before adding the terminal-close guard. Future implementation follows the TDD and language-rule skills required by `CONTRIBUTING.md`.

No live external MCP, paid model, forge, Docker execution or Windows stdio compatibility is established by these fixtures. Full review budgeting and finding validation remain separate work.
