---
docId: L04
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Tool connections and dispatch

Owner: [H03 tools and context](../hld/context.md).

## Connection lifecycle

Composition opens each configured server through `McpClient.connect` and retains its scoped session. Owned stdio transports launch once, using the configured executable, argument array, cwd and selected environment only. HTTP transports constrain destinations/redirects and credential placement.

`listTools` caches discovery per session, including concurrent discovery work. It validates names, pagination and schemas. Only configured tool permissions become the usable catalog. A failed connection is not silently retried or replaced.

## Model-visible routes

`reviewTools` prepares `capture_list_files`, `capture_read_file`, `capture_search` and `capture_read_diff`. It maps configured MCP operations to collision-free aliases such as `mcp_0_0`. The engine offers this list only when the selected binding declares tool support.

`ModelConversation` resolves an offered alias to its trusted route. `ToolDispatcher` sends capture requests to immutable source handlers or MCP requests to the selected session. Arguments/results must satisfy the route/schema contract. Paths cannot escape the capture; fingerprints detect changed data.

Discovery metadata and results are untrusted evidence. They cannot authorize additional tools.

## Failures and cleanup

Ordinary tool-error results can return to the model. Correctable captured-tool argument failures can trigger [one engine correction](./file-review.md). Required MCP capability failures block complete review; optional failures warn. Wire failure closes the unsafe session rather than reusing it.

Local defaults impose no separate MCP resource quotas or operation deadlines. The [shared run budget](./execution.md) still applies. Scope exit closes owned sessions/process groups; cancellation reaches owned work without targeting unrelated processes. Bare local tools are not sandboxed.

## Source and checks

- [`src/application/review-tools.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/review-tools.ts)
- [`src/mcp/client.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/client.ts)
- [`src/mcp/tools.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/tools.ts)
- [`src/mcp/transports.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/transports.ts)
- [`src/mcp/client.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/client.integration.test.ts)
