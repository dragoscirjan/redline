---
search: false
---

# Roadmap

This is a work map, not a feature announcement. The
[user support reference](../reference/support.md) identifies usable behavior.
Issues track work; they do not change root policy or authorize activation.

## Available foundation

The active application performs immutable local Git capture, configured MCP and
captured-source tool calls, native OpenAI Chat/Responses conversations, warmup
gating, finding/source checks, and create-only JSON/Markdown output. The CLI and
Linux amd64 Docker delivery have deterministic acceptance evidence in the
[candidate record](./cli-docker-candidate.md). This runtime remains unreleased.

The [local-review contract](./design/local-review-contract.md) records accepted
configuration and artifact decisions plus later amendments. Use active source
and the current user references when an older design statement differs.

## Undelivered work

| Work                                     | Current boundary                                                   | Decision or evidence still needed                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Replay and GitHub publication            | Provenance manifest emission works; commands and transports do not | Implement the [approved contract](./design/replay-publication-contract.md) under [#290](https://github.com/dragoscirjan/redline/issues/290), then separate external acceptance |
| Other native SDK families                | Anthropic and Gemini are declarations                              | Accepted binding/protocol contracts and two real SDK families in one concurrent validated review                                                                               |
| RPC and editors                          | Entry boundaries remain unfinished                                 | Shared versioned stdio transport, lifecycle and actual editor evidence                                                                                                         |
| Cache reuse and independent verification | Disabled/gated                                                     | Accepted identity, evidence revalidation and verification activation contracts                                                                                                 |
| Pi Durable                               | Shared interface exists; executor fails explicitly                 | Storage, redaction, cancellation, recovery and budget contracts from the [proposal](./design/runtime-contracts.md), plus separate production selection                         |
| Untrusted CI and production automation   | Review/release/publication workflows remain parked                 | Isolated configuration, read-only tool selection, credential limits and explicit activation                                                                                    |
| Other forges and VCSs                    | Named prototypes only                                              | Native target/position/capability fixtures and separately approved integration                                                                                                 |

## Before claiming delivery

A declaration, passing import or loopback fixture does not establish a delivered
adapter. Report source validation, deterministic tests, installed artifacts,
container execution and live external behavior as separate evidence. Follow
[CONTRIBUTING.md](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md)
and [VALIDATION.md](https://github.com/dragoscirjan/redline/blob/main/VALIDATION.md)
for the required gates. Completion does not authorize publication or release.
