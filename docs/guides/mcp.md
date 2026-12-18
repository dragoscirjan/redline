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
`warmup.maxToolCalls`, even if the model never calls their tools or discovery is
cached. They do not consume a file's allowance. Model-requested file-review
operations use that file's `review.maxToolCallsPerFile` allowance, including when
they read dependency or caller files. There is no combined run-wide tool-count
cap. Other shared run budgets still apply.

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

## Optional code indexing

The provider-name settings below describe the unreleased #317 checkout based on
`e26781a`, not a claim about a published npm release.

Indexing can help discover symbols and callers to inspect. It is disabled by
default. Keep `mcp: []` and `warmup.indexing.mode: "disabled"` for reviews that
need no external index. Captured-source reads remain available. No provider is
installed, enabled or required by a provider name.

For an external index, first obtain an independently trusted installation or
endpoint outside the reviewed repository. Approve its source access and any
model or network use separately. Know its selected tools, input schemas and
structured results before adding a connection to your private configuration.
Redline does not provision databases, index repositories automatically, translate
native responses or follow setup instructions returned by a tool.

The following candidates were inspected at pinned source revisions for #317.
These are source checks, not executed integrations or a supported-provider list.
The repository identities resolved to the names below without an API redirect
at inspection. Later revisions can differ.

| Candidate and inspected revision                                                                                                                                            | Upstream MCP capabilities                                                                                                                       | Readiness limits                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CodeGraphContext/CodeGraphContext, e1ec419](https://github.com/CodeGraphContext/CodeGraphContext/blob/e1ec4192b3edcc37d22178f601dd4c522e3d39c8/docs/docs/reference/mcp.md) | Stdio `cgc mcp start`; indexing jobs, `check_job_status`, `find_code`, `analyze_code_relationships`.                                            | A job ID is not completion. Poll completion/failure, then query. Jobs are held in memory across calls, not across restarts.                                                                                                            |
| [abhigyanpatwari/GitNexus, c98329f](https://github.com/abhigyanpatwari/GitNexus/blob/c98329f5f64736a10d3ce4dd7d946b4203c9a73c/docs/mcp-reference.md)                        | Stdio or HTTP; `list_repos`, `query` and graph tools.                                                                                           | `list_repos` reports freshness as `unknown`. Its context resource checks the index against its checkout, not automatically against Redline's capture.                                                                                  |
| [HKUDS/TokenWise, 250869e, nested FastCode server](https://github.com/HKUDS/TokenWise/blob/250869e4dbf6794ea3b4290b2f529e700f6f758a/FastCode/mcp_server.py)                 | FastCode offers stdio or legacy SSE, `code_qa`, `list_indexed_repos`, `search_symbol`, structure/summary/call-chain queries and `reindex_repo`. | Prefer stdio for Redline; legacy SSE is unsupported. Indexed-repository listings return text, not Redline readiness evidence. The separate `tokenwise mcp` server offers `tokenwise_recall` for prior tool results, not code indexing. |

For example, this root configuration fragment describes an already installed
CGC executable using the upstream [stdio launch form](https://github.com/CodeGraphContext/CodeGraphContext/blob/e1ec4192b3edcc37d22178f601dd4c522e3d39c8/docs/docs/getting-started/mcp-setup.md).
Replace both absolute paths with your approved installation and working directory
outside the reviewed repository. Supply any required backend environment and
selected credentials explicitly. No ambient environment is inherited.

```json
{
  "mcp": [
    {
      "id": "private-cgc",
      "required": false,
      "tools": [{ "name": "find_code", "readOnly": true }],
      "transport": {
        "kind": "stdio",
        "executable": "/opt/trusted-cgc/bin/cgc",
        "args": ["mcp", "start"],
        "cwd": "/opt/trusted-cgc",
        "environment": {},
        "credentials": {}
      }
    }
  ]
}
```

For GitNexus, use an independently trusted installed executable and Node runtime.
Useful repository queries need an index prepared independently with
`gitnexus analyze` in the intended repository. This is a manual prerequisite,
not an action performed by Redline. The server can start with no indexed
repositories and discover repositories analyzed later. Its registry is separate
from Redline's capture.

This fragment uses the pinned [CLI's default stdio command](https://github.com/abhigyanpatwari/GitNexus/blob/c98329f5f64736a10d3ce4dd7d946b4203c9a73c/gitnexus/src/cli/index.ts).
Replace the executable, working directory, Node search path and
`GITNEXUS_HOME` with approved absolute paths outside the reviewed repository.
Use the same explicit `GITNEXUS_HOME` for independent index preparation and this
connection so they use the same registry. `PATH` must locate the approved Node
runtime because the executable uses `/usr/bin/env node`.

```json
{
  "mcp": [
    {
      "id": "private-gitnexus",
      "required": false,
      "tools": [{ "name": "list_repos", "readOnly": true }],
      "transport": {
        "kind": "stdio",
        "executable": "/opt/trusted-gitnexus/bin/gitnexus",
        "args": ["mcp"],
        "cwd": "/opt/trusted-gitnexus",
        "environment": {
          "PATH": "/opt/trusted-node/bin:/usr/bin:/bin",
          "GITNEXUS_HOME": "/opt/private-gitnexus-state"
        },
        "credentials": {}
      }
    }
  ],
  "warmup": { "indexing": { "mode": "disabled" } }
}
```

For TokenWise's nested FastCode server, first prepare an independently trusted
Python environment with the server's dependencies outside the reviewed
repository. Use its [documented stdio launch](https://github.com/HKUDS/TokenWise/blob/250869e4dbf6794ea3b4290b2f529e700f6f758a/FastCode/mcp_server.py),
`python mcp_server.py`, not `tokenwise mcp`. The latter offers recall of prior
tool results, not code indexing. FastCode's legacy SSE mode is unsupported by
Redline.

Replace the Python executable, script and working-directory paths below with
your trusted installation. Supply the approved `MODEL`, `BASE_URL` and `API_KEY`
explicitly. The model and endpoint below are placeholders, not provider
recommendations. `REDLINE_FASTCODE_API_KEY` is an exact environment-variable
reference; set its value privately before starting Redline. Keep private
configuration and credentials outside the reviewed repository. Redline inherits
no ambient environment for this process and does not discover provider credentials.
Approve FastCode's separate model requests, endpoint access and source disclosure
before connecting; Redline's model binding does not configure them.

```json
{
  "mcp": [
    {
      "id": "private-fastcode",
      "required": false,
      "tools": [{ "name": "list_indexed_repos", "readOnly": true }],
      "transport": {
        "kind": "stdio",
        "executable": "/opt/trusted-fastcode/.venv/bin/python",
        "args": ["/opt/trusted-fastcode/mcp_server.py"],
        "cwd": "/opt/trusted-fastcode",
        "environment": {
          "MODEL": "approved-model",
          "BASE_URL": "https://models.example.com/v1"
        },
        "credentials": { "API_KEY": "REDLINE_FASTCODE_API_KEY" }
      }
    }
  ],
  "warmup": { "indexing": { "mode": "disabled" } }
}
```

Merge only the chosen connection into your private root configuration. These
source-checked examples were not run. They configure MCP connections only, with
indexing disabled, not indexing readiness. Discovery can still reject an
unsupported native schema. Dependency compatibility and the live integrations
remain untested. `readOnly` is your assertion about the selected operation, not
a process sandbox.

To select indexing, configure `probe`, `indexOrReuse` and `query` operations with
trusted arguments and matching result schemas, as described in the
[configuration reference](../reference/configuration.md#warmup-settings).
Preparation and query must attest the exact captured `repository`, `head` and
`sourceDirectory`; a live checkout or an old index is not interchangeable with
that capture. Redline accepts preparation only as `index` or `reuse`, then
requires a query with captured-file evidence. Reuse and persistence metadata are
observations, not a promise of cross-run reuse.

None of the inspected candidates has proven native compatibility with this
structured-result contract. A schema cannot extract evidence from text or add
missing capture identity. Do not copy native tool calls into readiness settings
and assume they work. If the required results are unavailable, leave indexing
disabled, or expect optional indexing to warn and remain not ready. Required
indexing failures block review; reducing a required setting is a separate owner
decision. Graph results select candidates to inspect. Findings still require
validated captured source and changed-line evidence.

After approving access, run a small [review](../get-started/first-review.md) with a
new output path. Read [coverage and warnings](./results.md) before relying on
results. If a tool fails, use [Troubleshooting](./troubleshooting.md) rather than
expanding host access or disabling required checks.
