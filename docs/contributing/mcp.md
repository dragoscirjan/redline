---
search: false
---

# Use shared MCP and captured-source tools

Implemented module and retained evidence.

The initial module contract came from [#242](https://github.com/dragoscirjan/redline/issues/242). The owner-approved [#297](https://github.com/dragoscirjan/redline/issues/297) continuation removes independent MCP limits from local reviews. The broader [runtime comparison](./design/runtime-contracts.md) remains a draft.

`src/mcp/client.ts` implements connections and discovery through `@modelcontextprotocol/sdk` `1.32.2`. `src/mcp/tools.ts` dispatches selected MCP tools and read-only captured-source tools. Zod `4.6.7` validates schemas, arguments and structured results through the shared bounded JSON Schema adapter. Wire schemas remain JSON Schema 2020-12. Unsupported keywords still fail before dispatch; defaults are annotations, not inserted values. Required fields, unknown-property rejection, JSON structural enum/const equality and Unicode string lengths retain their existing semantics. These are module APIs, not stable package exports or new CLI commands.

The [local review CLI](../get-started/first-review.md) now selects configured MCP connections and captured-source tools through the shared application. Its status reports `mcp: "configured-local"`. The [conversation module](./conversations.md) composes native turns and these tools with a shared run allowance; [warmup](./warmup.md) validates diagnostic observations. Local application composition supplies immutable byte fingerprints before captured-source tool export. RPC and publication remain unfinished. This module does not select a model runtime, make paid calls, or produce a validated review.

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

`callTool(session, { name, arguments })` requires successful discovery and an explicitly selected tool. It validates arguments before sending them. Successful structured output must match `outputSchema` when supplied. Tool-reported errors return `status: 'tool-error'`; protocol, validation, timeout and transport errors fail the Effect with a sanitized `McpFailure`. Errors never retain raw SDK messages. Once an external operation acquires a slot, validation, protocol, timeout or transport failure closes that connection. Overlapping calls reuse the same connection. Explicit module-caller admission limits can reject work as busy without cancelling an admitted call. A tool-reported error alone does not close the connection.

Discovery and successful calls are different observations. `observations()` records stage and outcome, not request or result content. `readiness()` reports optional failures as connection-ID warnings and required failures as `requiredCapabilityFailure`. A false failure flag does not prove that warmup, every required capability, or a review has completed. Callers must account for every configured connection and surface warnings. `isRequired(session)` reads trusted connection metadata without a network call or credential disclosure. Warmup uses it to discover required connections while leaving unused optional sessions untouched. No optional failure can be relabeled a complete clean review by this module.

Credentials are isolated per connection and redacted from returned catalogs, result strings and property names. HTTP-normalized credential values, selected bearer-token payloads and JSON-escaped credential spellings are also redacted. Redaction runs once; application run budgets account for returned envelopes. If distinct property names would become the same redacted key, it fails with `redaction-collision` instead of dropping a field. `redacted: true` means returned content differs from the original result. Returned tool data remains untrusted. Redaction is not a public-secret finding validator.

The supported schema subset uses JSON Schema 2020-12 objects. It permits types, property/required/additional-property constraints, item and length bounds, numeric bounds, enums, constants and descriptive fields. References, `$id`, `$defs`, regexes, formats, combinators and executable extensions are rejected. No remote schema fetch occurs. Schema depth is at most 16; JSON depth is at most 32. Shared acyclic values are allowed; actual cycles fail before serialization. Sparse arrays are rejected before serialization. Byte limits use the actual UTF-8 JSON size rather than an upper-bound estimate. This restriction is deliberate, not full MCP schema compatibility.

## Dispatch captured-source requests

Pass a `CapturedRevision` from [Git capture](./capture.md), the same `McpClient`, and a trusted map of connection IDs to acquired sessions into `ToolDispatcher.call(request, context)`.

External requests use `{ kind: 'mcp', connectionId, name, arguments }`. Connection ID and tool name stay separate, so identical names across servers do not collide. Captured requests use `{ kind: 'capture', name, arguments }` with one of these argument records:

| Name         | Arguments                                              | Result                                                                                                            |
| ------------ | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `list_files` | `{ prefix: string, limit: number }`                    | Sorted capture-relative paths, omitted count, inert entries and capture coverage. Use `prefix: ''` for all paths. |
| `read_file`  | `{ path: string, startLine: number, endLine: number }` | Caller-selected head-source lines with their original line endings. Line numbers start at 1.                      |
| `search`     | `{ query: string, limit: number }`                     | Literal, single-line text search with paths, line numbers and unchanged matching lines.                           |
| `read_diff`  | `{ fileId: string }`                                   | The changed-file patch selected through the authoritative version-2 manifest. IDs are six decimal digits.         |

List and search result counts are positive safe integers selected by the caller. Read ranges have no separate line-count cap. Search queries must be nonempty single-line text. Binary, invalid-UTF-8 and oversized search files are omitted explicitly. Match caps and capture omissions set `complete: false`; they are not evidence of a complete clean review. Direct oversized or invalid reads fail. A missing captured file returns the safe `source-missing` code; access failures return `access-denied`, without OS error paths or messages. Reads reject traversal, symlink files, symlink directories and nonregular files. File walks stop after 20,000 entries or directory depth 32.

`read_file` and `search` can also return optional `citationLines` with exact line numbers and single-line evidence. Search entries include their captured path. Evidence removes only the LF terminator, preserving indentation, a preceding CR and any BOM. The original `text` and search matches remain unchanged. This formatting data uses at most 16 KiB, reports partial data through `citationLinesTruncated`, and is omitted when it cannot fit the existing result bound. Its truncation does not truncate source text or change `complete`. These entries are lookup data, not proof of a caller relationship or acceptance of a finding; source validation still runs.

All operations read the captured source or bundle, never `repositoryDirectory` or the live checkout. Reads preserve source bytes, including a leading UTF-8 BOM, before selected-credential redaction. Base-tree enumeration, arbitrary shell, regex search, writes, session-history queries, codemode, plugins and installers are deliberately absent. Future finding validation must still resolve authoritative evidence from the capture.

## Share connections for the review

The CLI constructs one MCP client for the review. It acquires each configured connection during setup and shares the same session map with warmup and every file/model conversation. A stdio server starts once per configured connection, not once per model request. HTTP connects to an already-running endpoint. Captured-source tools execute in process and do not launch an MCP server.

The default client imposes no separate connection, discovered-tool, discovery-page, byte, attempt, concurrency, connection-timeout, operation-timeout or lifetime ceiling. The dispatcher does not serialize different conversations through one global permit. Calls within one model conversation still follow native batch order. Discovery is cached for each session; later calls do not reconnect or rediscover tools.

The installed MCP SDK always creates a request timer. Redline uses the maximum supported JavaScript timer duration, `2_147_483_647` milliseconds, rather than inheriting the SDK's 60-second default. This is a timer constraint of the selected MCP SDK, not a configurable review/model budget ceiling; review and model deadlines use Effect's long-duration clock. The enclosing Effect scope cancels requests at the configured run deadline or on explicit cancellation. Cleanup retains its TERM/KILL and HTTP termination grace periods; those do not limit active tool access.

The [run-wide review/model budgets](./conversations.md#budget-semantics) remain explicit and enforced. Tool calls, returned envelopes and conversation history consume those configured budgets. Capture source-size, inventory, path, symlink and integrity rules also remain enforced. Neither correction nor retry resets the run budget. A malformed schema, unauthorized tool, missing required source or transport failure still blocks the affected review.

Without independent MCP resource caps, a noisy or slow server can consume more host resources until the review stops or is cancelled. Only configure trusted servers with approved host permissions. Resource accounting is not a sandbox.

For existing module callers, `new McpClient({ profile, limits })` still accepts optional positive safe-integer limits. These are caller-selected opt-ins with no fixed upper ceiling; unknown keys fail. The CLI supplies none. Explicit finite lifetimes begin at client construction and never reset between connections. Application-owned connection, call, captured-source and lifetime timers re-arm against the same monotonic deadline when a finite duration exceeds the platform timer range. Completed or cancelled work clears the timer. MCP SDK request timers remain separately clamped to the platform maximum. The module's `usage().bytes` counts external MCP stdout, discarded stderr and HTTP traffic, not local captured-source scans. These wire counters are distinct from the application's serialized envelope accounting. No retry scheduler is added.

## Verify the module

Successful runs generate [terminal and HTML coverage reports](./quality.md#scope-and-compatibility) for all active source files, including untested files. Focused runs replace the previous report; they do not measure the full suite.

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
mise exec -- pnpm exec vitest run src/mcp/client.integration.test.ts src/mcp/captured-source.integration.test.ts src/application/local-review.integration.test.ts package.integration.test.ts
```

These tests use synthetic real stdio children, loopback Streamable HTTP JSON/SSE servers, temporary captures, and offline-installed Node/Bun artifacts. Default-client regressions cover access after two minutes, more than 100 calls, overlapping requests and transport results beyond the former byte caps. Review-application tests require two model conversations to reach the same stdio process before either tool call can finish, then verify one startup and process cleanup. Tests of finite limits explicitly opt in through the module API; those limits are not CLI defaults. They check pagination, collisions, permissions, schemas, results/errors, bytes, timeouts, cancellation, credential isolation, owned descendants and preservation of an unrelated fixture process. Installed artifacts execute the actual stdio and Streamable HTTP JSON/SSE clients under both Node and Bun, not imports alone. The synthetic HTTP servers run in Vitest's Node process.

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

No live external MCP, paid model, forge, Docker execution or Windows stdio compatibility is established by these fixtures. Full review budgeting and finding validation belong to the separate application and review-core checks, not these module fixtures.
