# CLI reference

This reference follows the site's next-release interface. Use the `redline`
command established by [installation](../get-started/index.md), not a different
executable selected accidentally from PATH.
The default launcher uses Node 24 or later. `REDLINE_ENV=bun` selects packaged
TypeScript through an already installed Bun; recorded acceptance used Bun 1.4.4.

## Commands

| Command                                   | Behavior                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `redline --help`, `redline review --help` | Show syntax without model work                                                            |
| `redline --version`                       | Print package metadata; version alone does not establish capabilities                     |
| `redline status`                          | Show implemented/unavailable capabilities and local-execution warning                     |
| `redline status --json`                   | Emit machine-readable capability status without reading review input or calling a model   |
| `redline review`                          | Capture local Git changes, run configured model/tool review and write validated artifacts |
| `redline-review`                          | Alternate executable; accepts the same review arguments without `review`                  |

Status includes `phase: "local-review"`, `review: "local-git"`,
`docker: "local-review-candidate"` and `publication: "not-implemented"`.
It does not load private review configuration, check a key or probe a provider.
Other interfaces listed as unavailable in [Support](./support.md) have no runnable
workflow here.

## Review syntax

A committed review requires both `--head` and `--comparison`:

```text
redline review --repository <absolute-path> --base <revision>
  --head <revision> --comparison <direct|merge-base>
  --output <new-absolute-path> [--config <absolute-path>]
  [--verbose] [--progress]
```

A working-tree review replaces head/comparison:

```text
redline review --repository <absolute-path> --base <revision>
  --worktree <staged|unstaged|all> [--untracked]
  --output <new-absolute-path> [--config <absolute-path>]
  [--verbose] [--progress]
```

| Option                               | Required/default               | Meaning                                                                          |
| ------------------------------------ | ------------------------------ | -------------------------------------------------------------------------------- |
| `--repository <absolute-path>`       | Required                       | Non-bare Git worktree to capture                                                 |
| `--base <revision>`                  | Required, no default           | Base revision available locally                                                  |
| `--head <revision>`                  | Required for committed mode    | Committed head revision available locally                                        |
| `--comparison <direct\|merge-base>`  | Required for committed mode    | Exact tree comparison or resolved common-ancestor comparison                     |
| `--worktree <staged\|unstaged\|all>` | Alternative to head/comparison | Index, working-tree/index difference, or combined snapshot                       |
| `--untracked`                        | Off                            | Include eligible untracked files with `unstaged` or `all` only                   |
| `--config <absolute-path>`           | Optional flag, required file   | Override `~/.config/redline/redline.json` without fallback                       |
| `--output <absolute-path>`           | Required                       | New directory outside the canonical reviewed repository, with an existing parent |
| `--verbose`                          | Off                            | Expand final terminal inventories, attempts and full model context               |
| `--progress`                         | Off, no alias                  | Show live stderr lifecycle/progress display                                      |

`--head` or `--comparison` combined with `--worktree` fails. `--untracked` fails
with committed or staged selection. Relative repository/output paths fail
preflight. No target, base, output or comparison is guessed. No history is
fetched. See [Select changes](../guides/select-changes.md) for executable examples
and eligibility limits.

## Configuration and disclosure

The selected private file must be outside the canonical reviewed repository.
The default uses `HOME` on Unix or `USERPROFILE` on Windows. The loader does not
use `XDG_CONFIG_HOME`, repository/parent discovery, legacy flag migration or
ambient SDK credentials. A failed explicit file has no fallback. See
[Configuration](./configuration.md) for precedence and defaults.

After argument/configuration validation, the CLI prints the unsandboxed local
warning before capture/model work. Reviews export source and can incur charges.
Additional MCP disclosure and command/network/file permissions need separate
approval. Do not select publication credentials.

## Terminal presentation

Final report text goes to stdout; warnings and opt-in progress go to stderr.
Default reports show status, reviewed/omitted/finding totals, verdict, findings,
grouped recorded limitation reasons and the `Reports` footer. Omission and
rejection categories each show at most eight reason groups, with further details
retained in saved reports.

`--verbose` adds omitted/excluded path inventories, per-file omission reasons,
attempt diagnostics, impact notes and selected-query observations. It changes no
model calls, review settings, results or exit mapping. A new review still incurs
work. Open old saved reports instead of rerunning to expand them.

`--progress` uses an interactive two-row display with an actually active file,
an additional-active count when needed, and a bounded queued/running/completed
file strip. Clean, finding-bearing and omitted outcomes are distinct. The
processed count includes omissions, not just successful reviews; it is not a
coverage guarantee. Long strips use an ellipsis. Very narrow terminals use
clipped lifecycle lines. Redirected stderr or `TERM=dumb` uses plain lifecycle
lines with no per-file feed, ANSI animation or carriage returns. `NO_COLOR`
disables color but retains interactive animation when supported.

TTY final reports use status/verdict colors and display-cell wrapping.
`NO_COLOR`, `TERM=dumb` or redirection disables report color. Oversized glyphs can
become `?` in narrow terminal output; saved artifacts retain their text. Paths
and displayed content pass through sanitization and selected-credential
redaction. Success, failure and cancellation stop progress rendering.

## Exit status

| Code  | Meaning                                                                       |
| ----- | ----------------------------------------------------------------------------- |
| `0`   | Help/status success, or a completed review with or without findings           |
| `1`   | Incomplete, failed, deadline-exhausted or artifact-write/presentation failure |
| `2`   | Invalid command/options, target arguments or trusted configuration            |
| `130` | Cancelled review                                                              |

A source-validated defect can produce `status: "completed"`, a `blocked` verdict
and exit `0`. Empty findings after required omissions do not establish a clean
review. Read [results](../guides/results.md), not only the process exit.

Existing output and capture-time path checks fail after preflight and return
`1`, not `2`. Cancellation or early capture failure can prevent final reports;
partial capture or diagnostics are not completion. The writer retains completed
artifacts after later failures. Retry only after correcting the cause, with a
new output directory.
