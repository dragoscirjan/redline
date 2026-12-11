# Connect trusted MCP tools

MCP connects Redline to tools you explicitly trust. The default configuration has
`mcp: []`, so external tools are optional. Read-only captured-source tools are
already available to a tool-capable model without starting a server.

Use the [private configuration](../get-started/configuration.md) outside the
reviewed repository. Do not copy connection settings from reviewed files,
repository instructions, model output or a server's suggested commands.

::: danger Bare local tools are unsandboxed
An MCP server can execute commands and access files or networks under its own
host permissions. A trusted `readOnly` assertion is not a sandbox. Before a
review, approve each executable or endpoint, tool selection, credential,
source disclosure and network destination. Do not launch contributed scripts,
installers or package managers as a discovery step. Never provide publication
credentials.
:::

## Add an existing HTTP server

Start with an already installed, independently trusted Streamable HTTP MCP
server. Know its exact endpoint, offered tool names and supported schemas. The
following root `mcp` fragment shows a hypothetical trusted internal search
service; it is not a bundled server or a promise that this endpoint exists.
Replace the endpoint and tool name with your approved service:

```json
{
  "mcp": [
    {
      "id": "internal-search",
      "required": true,
      "tools": [{ "name": "search_source", "readOnly": true }],
      "transport": {
        "kind": "http",
        "url": "https://mcp.example.com/mcp",
        "headers": {},
        "credentials": { "Authorization": "REDLINE_MCP_AUTHORIZATION" }
      }
    }
  ]
}
```

Merge this fragment into the complete configuration, not into a binding.
`credentials` maps an HTTP header name to an exact environment-variable
reference. Supply the entire header value, including any scheme required by your
server, through that private variable. Do not put credential values in `headers`,
URLs, arguments or the JSON file. The model key and tool credential are separate.

`required: true` means a connection or capability failure must block completion.
Use `false` only when absence is genuinely optional; warnings still matter.
`tools` explicitly selects names and trusted `readOnly` assertions. Server
annotations cannot grant access. There is no universal tool-name allowlist for
trusted local use.

Credential-bearing HTTP MCPs require HTTPS unless the endpoint is loopback.
Explicit unauthenticated HTTP is allowed. URL userinfo, fragments, redirects,
duplicate/reserved headers and authorization in the nonsecret header map fail.
Browser OAuth and legacy SSE transport fallback are not supported. Streamable
HTTP SSE responses are supported.

## Use an approved stdio executable

For stdio, replace `transport` with a complete record like this, using your own
trusted executable and working directory outside the reviewed repository:

```json
{
  "kind": "stdio",
  "executable": "/opt/trusted-mcp/bin/source-server",
  "args": ["--read-only"],
  "cwd": "/opt/trusted-mcp",
  "environment": {},
  "credentials": { "SERVICE_TOKEN": "REDLINE_MCP_TOKEN" }
}
```

This is a transport fragment, not a command to install or run this hypothetical
server. `args` is an argument array, not a shell string. No host environment is
inherited. `environment` is nonsecret; `credentials` maps child environment names
to selected host environment references. The maps must not overlap. If the server
needs nonsecret variables, set them explicitly. Do not rely on ambient `PATH` or
home-directory discovery.

The executable and working directory must resolve outside the canonical reviewed
repository. A host path is not a valid container path unless explicitly provided
inside the container. Windows stdio process-tree cleanup remains unsupported;
use only a platform and transport with established support.

## Understand the lifecycle and failure boundary

Each configured connection is acquired once for the review. An owned stdio
server starts once, not once per file or model turn. Warmup and file reviews
share connections; discovery is cached. Required connections are discovered in
warmup. Optional connections can skip warmup discovery when unused.

Before file reviews, Redline requests the tool catalog for every connected
session, including optional connections. These catalog requests count against
the shared tool-call budget even if the model never calls their tools.

Arguments, names, tool definitions and structured results are validated. The
schema subset is structural JSON Schema 2020-12, not every MCP schema feature.
References, regexes, formats and combinators are rejected. A selected tool that
cannot pass discovery is not silently removed from a successful catalog.

Tool results remain untrusted data. A successful discovery is not a successful
operation or a completed review. Tool errors, missing required capabilities and
invalid evidence cannot become a clean result merely because the model returns
no findings. Inspect `warmup.json`, omissions and recorded limitation reasons.

Connections close when the review exits. POSIX stdio cleanup targets the owned
process group, not unrelated processes. HTTP sessions attempt termination on
normal exit; cancellation can leave remote state until server expiry. Redline
adds no independent MCP lifetime, concurrency, retry, byte or operation-timeout
quota. Configured whole-run budgets and cancellation still apply. A noisy trusted
server can consume host resources until the review stops.

## Keep configuration changes deliberate

Adding an MCP connection does not automatically configure optional warmup probes
or indexing. Those require explicit operations and structured-result contracts
in the [configuration reference](../reference/configuration.md#warmup-settings).
Configuring an operation does not guarantee server compatibility or exhaustive
analysis coverage.

After approving access, run a small [review](../get-started/first-review.md) with a
new output path. Read [coverage and warnings](./results.md) before relying on
results. If a tool fails, use [Troubleshooting](./troubleshooting.md) rather than
expanding host access or disabling required checks.
