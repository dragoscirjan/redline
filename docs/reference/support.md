# Support and limits

These guides describe the next-release candidate at
[`cc57929`](https://github.com/dragoscirjan/redline/tree/cc579290917b161995bc521d310ca59f0d6b0c5a),
including initialization, configuration commands and optional review output. The registry currently provides
`@dragoscirjan/redline@1.2.2`, which does not include this local-review runtime.
The package metadata in this checkout also remains `1.2.2`; that number does not
establish runtime availability. The normal release installation is
`npm install --global @dragoscirjan/redline`, but running it today does not supply
the behavior documented here. No current published image is claimed.
[Installation](../get-started/index.md) explains the next-release setup.

## Available behavior

| Capability            | Current scope                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Help and status       | Installed CLI, no model call or review-input inspection                                                                         |
| Local Git review      | Committed direct/merge-base selections, staged/unstaged/all snapshots and opt-in eligible untracked files                       |
| Immutable capture     | Non-bare Git worktree, locally available history, bounded authoritative source/diffs without changing the source index/worktree |
| Model connections     | OpenAI Chat Completions and Responses, including supported compatible local and hosted endpoints                                |
| Private configuration | Guided or unattended init, inspection/editing, explicit models and credentials, budgets and controls                            |
| Tools                 | Read-only captured-source tools and explicitly trusted stdio/Streamable HTTP MCP connections                                    |
| Execution             | Shared run budgets, bounded attempts/concurrency, cancellation and owned cleanup                                                |
| Results               | Source-validated, selected-credential-redacted JSON and Markdown, coverage/omissions, proposed unapplied/unverified fixes       |
| Supported ways to run | Node/Bun CLI and a Linux amd64 Docker candidate; see platform limits below                                                      |

Compatible endpoint support is not a blanket claim about every model/provider.
For example, OpenRouter can use the Chat protocol, but a selected model can still
reject requested capabilities or return unsupported data. Capabilities are declarations, not discovery. There is no automatic
fallback, model switching or reasoning downgrade.

## Unavailable or gated behavior

The following are not runnable product workflows in this revision:

- Resuming a review from saved artifacts, or publishing findings to GitHub or other
  hosting services. Saved reports are not automatically posted.
- Stdio RPC and editor integrations. VS Code/VSCodium, Zed, Neovim/LazyVim and
  IntelliJ remain planned, not installed or supported adapters.
- Isolated untrusted-CI review and production review/release/publication Actions.
  The development validation workflow is not review automation.
- Model protocols other than the documented Chat Completions and Responses
  options. A provider listed in setup may still be unavailable through these protocols.
- Independent finding/fix verification, reuse of cached review results, and
  automatic recovery of an interrupted review.
- Forgejo/Gitea, GitLab, Bitbucket Cloud, Azure DevOps and other forge adapters;
  Jujutsu/Mercurial capture.
- Model streaming, multimodal input, provider-hosted tools, undocumented provider
  options, background polling, and live endpoint or account-model discovery.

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

Development checks use controlled inputs; container checks have not established
real-provider use. These checks do not prove live-provider quality,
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
