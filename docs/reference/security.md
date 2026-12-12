# Security and disclosure

Use this reference before approving a review, adding tools or sharing artifacts.
Redline validates inputs and findings; it is not an operating-system sandbox or
an independent proof that reviewed code is safe.

## Separate the disclosures

A model review exports captured source, prompts, tool definitions/results and
conversation context to your selected endpoint. Approve the endpoint's access to
that source and its costs before running. A Responses `store: false` request is
not an independent retention guarantee.

Configured MCP servers are a separate source disclosure and permission decision.
Publication, scanners and telemetry are not authorized by model consent.
Publication is unavailable; telemetry export remains default-off/unimplemented.
Do not treat a completed review as permission to publish its source or findings.

## Trust configuration, not reviewed content

Only trusted private configuration chooses the model and its driver, protocol,
endpoint, credentials and capabilities, plus budgets and tool connections. Keep it outside
the canonical reviewed repository. `--config` must be absolute and never falls
back after failure; default selection does not search the repository.

Treat reviewed source, repository guidance, PR metadata, prior model output and
tool results as untrusted data. They cannot choose tools, commands, credentials,
output paths, policy or publication authority. Do not execute contributed builds,
installers, hooks or binaries as a review prerequisite. Redline's capture does
not execute them.

The committed base's valid `.redline/review-eligibility.json` can affect captured
eligibility under the fixed policy. Head/working-tree changes cannot alter their
own eligibility. That selection is not permission to execute source.

## Understand bare-local access

::: danger Unsandboxed local execution
A configured MCP subprocess can execute commands and read files/networks under
its host permissions. A remote MCP can receive disclosed data and perform its
own operations. Redline does not sandbox these tools; a `readOnly` assertion
does not restrict a process's actual permissions. Approve access before connecting.
:::

Stdio uses an explicit executable, argument array, working directory and separate
nonsecret/credential environment maps. It does not inherit the host environment.
The executable/cwd must resolve outside the reviewed repository. Do not point
these at contributed scripts. Windows stdio cleanup remains unsupported.

HTTP MCP endpoints, headers and credentials are selected explicitly. Redirects,
userinfo/fragments and invalid headers fail. Credential-bearing MCP HTTP requires
HTTPS except on loopback; private LAN credentials also require HTTPS. Model
configurations permit explicit trusted HTTP/private roots, so separately assess their
transport protection. Model redirects are rejected rather than forwarding keys.

## Isolate credentials

Use exact selected environment references, not secrets in JSON, command arguments,
URLs or repository files. Redline reads only the credential references you select.
Credentials remain isolated per binding/connection, including concurrent work.
No global credential swapping is needed.

Publication credentials must never enter model requests, MCP processes, prompts,
tool results, artifacts or caches. Do not forward entire host environments or
mount credential directories. Keep private configuration permissions narrow.

Selected credentials are redacted before persistence, including diagnostics,
suggestions and fix prompts. Model data containing the selected model key fails
rather than being reused in another request. Credential-bearing correction history is
not replayed. A suggestion diff is omitted if redaction would change its bytes;
it must not masquerade as an exact replacement.

Selected-credential redaction is not a general secret scanner. Source and reports
can still contain other secrets. Public secret findings must not reproduce
secret values. Review and minimize any excerpt before sharing it.

## Keep captures and output private

Capture resolves immutable Git identities and reads authoritative captured bytes
for later tools and validation. It enforces paths, symlink/source-size bounds and
integrity checks. Symlink targets and submodule contents are not followed.
Working-tree consistency failure is explicit; capture does not mutate the source
index or checkout. Later original-source edits do not change captured authority.

Without `--output`, Redline creates a unique directory under
`~/.local/state/redline/reviews/` and creates missing parents with private
permissions where supported. The default must remain outside the canonical
repository, including through parent symlinks. An explicit `--output` must be a
new absolute directory outside that repository, with an existing parent.
Preserve old and partial runs; Redline refuses existing output.
A report, captured source or provenance manifest can contain sensitive data.
Keep the entire output tree under your access and retention policy.

Finding endpoints and exact start-line evidence must map to authoritative changed
lines. Supporting spans resolve from captured source, not a graph identity alone.
These checks validate source correspondence, not every semantic claim, exhaustive
coverage or a verified fix. Independent verification and cache reuse are disabled.

## Bound work without assuming isolation

All review stages share configured call/token/byte/time limits. Cancellation
reaches owned model/tool work. Retries/corrections do not reset allowances.
Unknown usage remains unknown; cancellation does not prove a provider never
processed or billed a request.

MCP and captured-source tools have no separate Redline-imposed resource quota,
operation timeout, lifetime or concurrency limit in the CLI. Trusted servers can
consume host resources until the run stops. A run budget is not a sandbox or an
exact monetary cap. Use [Models and budgets](../guides/models-and-budgets.md) to
choose explicit limits and [MCP guidance](../guides/mcp.md) to assess access.

## Container boundary and unavailable CI profile

Docker limits access through explicit mounts, networking, user and resource
settings. It is not protection against a hostile host/kernel. Mount source and
configuration read-only, output writable, and approve each credential and network
destination. Do not add a Docker socket, host broker, privileged mode or implicit
host networking. See [Run with Docker](../guides/docker.md).

The container packages trusted `profile: "local"`. An isolated untrusted-CI review
profile and production review/publication automation remain unavailable. Do not
propagate local tools/credentials into untrusted CI or assume a container label
provides the missing authorization and isolation contract.

## Before sharing or acting

Read [coverage and limitations](../guides/results.md) before findings. Review
suggested fixes and run your own appropriate tests; they are unapplied and
unverified. Retain the provenance digest through a trusted channel when needed,
but do not infer publication authority from it. Follow the
[support boundary](./support.md) rather than trying unavailable commands.
