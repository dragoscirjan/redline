# Support and limits

This is next-release documentation for the implementation at `24fe6a50`, with
the documentation update for issue #300. The registry currently provides
`@dragoscirjan/redline@1.2.2`, which does not include this local-review runtime.
The package metadata in this checkout also remains `1.2.2`; that number does not
establish runtime availability. The normal release installation is
`npm install --global @dragoscirjan/redline`, but running it today does not supply
the behavior documented here. No current published image is claimed.
[Installation](../get-started/index.md) explains the next-release setup.

## Available behavior

| Capability              | Current scope                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Help and status         | Installed CLI, no model call or review-input inspection                                                                         |
| Local Git review        | Committed direct/merge-base selections, staged/unstaged/all snapshots and opt-in eligible untracked files                       |
| Immutable capture       | Non-bare Git worktree, locally available history, bounded authoritative source/diffs without changing the source index/worktree |
| Native models           | OpenAI SDK Chat Completions and Responses; supported compatible endpoint shapes through the same SDK                            |
| Trusted configuration   | Private external JSON, explicit bindings/roles/capabilities/credentials, defaultable budgets and controls                       |
| Tools                   | Read-only captured-source tools and explicitly trusted stdio/Streamable HTTP MCP connections                                    |
| Execution               | Shared run budgets, bounded attempts/concurrency, cancellation and owned cleanup                                                |
| Results                 | Source-validated, selected-credential-redacted JSON and Markdown, coverage/omissions, proposed unapplied/unverified fixes       |
| Delivery implementation | Installed Node/Bun CLI and Linux amd64 Docker definition with deterministic fixture evidence                                    |
| Provenance foundation   | Manifest emission and CLI digest handoff only, not artifact replay or target authorization                                      |

Compatible endpoint support is not a blanket claim about every model/provider.
For example, the Chat driver accepts supported OpenRouter tool-call `index` and
reasoning metadata shapes, but a selected model can still fail schema or control
checks. Capabilities are declarations, not discovery. There is no automatic
fallback, model switching or reasoning downgrade.

## Unavailable or gated behavior

The following are not runnable product workflows in this revision:

- Artifact replay and GitHub/other-forge publication. Provenance emission and pure
  GitHub body formatting do not implement transport or authorization.
- Stdio RPC and editor integrations. VS Code/VSCodium, Zed, Neovim/LazyVim and
  IntelliJ remain planned, not installed or supported adapters.
- Isolated untrusted-CI review and production review/release/publication Actions.
  The development validation workflow is not review automation.
- Native Anthropic Messages, Gemini and other SDK families. Two OpenAI protocols
  or endpoints do not satisfy mixed-SDK acceptance.
- Independent finding/fix verification, result-cache reuse and Pi Durable
  execution/recovery. Prototype types or explicit unfinished methods are not
  available features.
- Forgejo/Gitea, GitLab, Bitbucket Cloud, Azure DevOps and other forge adapters;
  Jujutsu/Mercurial capture.
- Model streaming, multimodal input, hosted tools, arbitrary SDK options,
  background/deferred polling and automatic endpoint/model discovery.

Do not use old harness/indexing flags or preceding-runtime commands as a fallback.
They describe a different implementation. The parked archives are not installation
instructions for this runtime.

## Environment and evidence limits

Node requires version 24 or later. Recorded installed-package checks used Node
24.21.0 and Bun 1.4.4. An older global Bun is not equivalent to that evidence.
Docker's tested platform is Linux amd64 on a Linux Docker Engine with UID/GID
`1000:1000`. Other architectures, Docker Desktop, rootless engines and alternate
runtime users remain untested. Windows stdio MCP process-tree cleanup fails
explicitly; Windows-specific capture/process behavior is not established by the
POSIX fixtures.

Deterministic tests use temporary Git repositories, actual SDK/MCP loopbacks and
offline-installed packages. Historical Docker acceptance used synthetic endpoints
with no external network. These checks do not prove live-provider quality,
billing accuracy, arbitrary MCP compatibility, a real provider in Docker,
exhaustive coverage, security against hostile hosts, real forge/editor use or
production readiness. A docs build does not prove usability or successful human
walkthroughs.

## What completion means

Execution `completed` and exit `0` do not mean no findings or permission to merge.
A source-validated defect can give a blocked verdict. Missing required coverage,
source or unresolved evidence must remain incomplete, not clean. Omitted context
and bounded static-import candidates do not prove absent callers/tests.

Source validation checks schema, changed-line identity and captured evidence.
It is not independent semantic verification. A supplied fix is unapplied and
unverified. Read [results](../guides/results.md) before acting and
[security](./security.md) before disclosing source or artifacts.

## Get help

Use [Troubleshooting](../guides/troubleshooting.md) first. If you need maintainer
help, use the [issue tracker](https://github.com/dragoscirjan/redline/issues) and
include distribution revision/digest, runtime/OS, safe error code/stage/field,
execution status and a minimal non-sensitive description. Do not upload private
configuration, credentials, captured source or full raw provider responses.
Reproduce with synthetic input where possible. A support request does not
authorize more spend, access or publication.
