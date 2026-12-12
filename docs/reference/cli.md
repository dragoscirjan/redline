# CLI reference

This reference follows the site's next-release interface. Use the `redline`
command established by [installation](../get-started/index.md), not a different
executable selected accidentally from PATH.
The command uses Node 24 or later by default. To use an already installed
Bun 1.4.4 instead, set `REDLINE_ENV=bun`.

## Commands

| Command                                   | Behavior                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| `redline --help`, `redline review --help` | Show syntax without model work                                                                |
| `redline init`, `redline config init`     | Initialize a minimal private config, guided or unattended; never overwrite an existing target |
| `redline config get [key]`                | Print effective settings, or stored settings with `--stored`; no credential resolution        |
| `redline config set <key> <value>`        | Validate and atomically edit an existing config; values are JSON or non-JSON text             |
| `redline --version`                       | Print package metadata; version alone does not establish capabilities                         |
| `redline status`                          | Show implemented/unavailable capabilities and local-execution warning                         |
| `redline status --json`                   | Emit machine-readable capability status without reading review input or calling a model       |
| `redline review`                          | Capture local Git changes, run configured model/tool review and write validated artifacts     |
| `redline-review`                          | Alternate executable; accepts the same review arguments without `review`                      |

Status includes `phase: "local-review"`, `review: "local-git"`,
`docker: "local-review-candidate"` and `publication: "not-implemented"`.
It does not load private review configuration, check a key or probe a provider.
Other interfaces listed as unavailable in [Support](./support.md) have no runnable
workflow here.

Every command and nested command supports its own `--help` without a config,
credentials, model calls, or MCP startup.

## Configuration commands

```text
redline init [--config <absolute-path>] [--non-interactive]
  [--provider <catalog-id|local>] [--endpoint <url>] [--model <id>]
  [--protocol <openai-chat-completions|openai-responses>]
  [--auth <none|api-key>] [--credential-env <name>] [--supports-tools]
redline config init [same options]
redline config get [key] [--stored] [--config <absolute-path>]
redline config set <key> <value> [--config <absolute-path>]
```

All three operations select the default `~/.config/redline/redline.json` unless
`--config` selects another complete file. Repeated `--config` uses its last value;
files never merge. Initialization warns and exits `0` for any existing target,
including a malformed file or dangling symlink. It never replaces that target.
Successful initialization exits `0`; invalid input or I/O failure exits `2`.
Without a terminal, missing required arguments fail instead of prompting.
Declining confirmation or cancelling a guided prompt exits `0` without creating
a file. Guided choices use searchable menus and confirmations on stderr.

`--provider` defaults to `local`. In a terminal, the provider menu appears first
unless the flag already selected it. Type in the picker to filter names and IDs;
matching ignores case and surrounding spaces. Empty input shows all choices.
Unavailable entries remain disabled, and cancelling saves nothing.
Known hosted providers supply their default URLs. Entries that require an
unsupported protocol remain visible but disabled. Browser-based provider login
is unavailable. A listed provider is not a guarantee of model compatibility or
account access. Use `redline init --help` for the current provider IDs.

`local` asks for the server's API root, suggesting `http://127.0.0.1:11434/v1`.
Hosted providers use catalog URLs. Account-specific templates ask for their
connection fields, such as an account ID or Azure resource name, not a generic
hosted URL. An explicit `--endpoint` and `--protocol` can configure a trusted
compatible proxy. The proxy must support the selected protocol.

When `--model` is omitted in an interactive terminal, hosted providers offer a
searchable model picker. It matches names and IDs and includes **Enter a
custom model ID** for unlisted models and private deployments. Local or empty
catalogs use direct model-ID input. The credential-variable prompt appears after
model selection. The list does not check your account's available models;
no key values are read and no endpoint is queried. `--model` bypasses the picker.

`--non-interactive` disables prompts and requires `--model`. A nonempty `CI`
value other than `false` also disables prompts, even when stdin is a TTY. Local
setup requires `--endpoint`. Hosted providers supply their API URL, but
account-specific templates require a complete explicit `--endpoint` during
unattended setup. Unresolved templates fail without creating a file.

For hosted providers, the default `--protocol` depends on the selected provider.
OpenAI defaults to `openai-responses`, not Chat. Local or explicit endpoint
overrides default to `openai-chat-completions`, which calls `/chat/completions`.
To select OpenAI Chat explicitly, provide both `--endpoint https://api.openai.com/v1`
and `--protocol openai-chat-completions`. `openai-responses` calls `/responses` and
requires actual Responses compatibility.
`--auth none` sends no authorization and is the local default. `api-key` is the
hosted default. `--credential-env` selects the variable's name, never its value.
OpenAI defaults to `OPENAI_API_KEY`; OpenRouter defaults to `OPENROUTER_API_KEY`.
Other providers suggest `REDLINE_MODEL_KEY`. Redline reads only the reference
you select. These names are editable in the wizard
or through the flag. Local `api-key`
authentication needs an explicit reference. Values are resolved only during
review, not during configuration management.
`--supports-tools` declares native tool support; it defaults to false. Other
capabilities remain undeclared until explicitly edited. No option probes a model.

`get` prints JSON and expands defaults. Without a key, it prints the configuration.
`--stored` selects only the persisted representation. Dotted keys address objects
and numeric array indices, for example `model.model` or `mcp.0.id`. An absent stored key
fails with exit `2` even if an effective default exists. `set` parses JSON first;
if that fails, it uses the literal string. For example, `2` is a number, `false`
is a boolean, and `'"2"'` is a JSON string containing `2`. Arrays preserve the
supplied order and replace the selected value; field validation determines
whether duplicates are legal. Unknown, prototype-sensitive, or invalid paths
and values fail without changing file bytes. `set` is explicit editing, so the
initialization no-overwrite rule does not prevent validated edits.

See [Connect a model](../get-started/configuration.md) for a local-first walkthrough.

## Review syntax

A committed review requires both `--head` and `--comparison`:

```text
redline review --repository <absolute-path> --base <revision>
  --head <revision> --comparison <direct|merge-base>
  [--output <new-absolute-path>] [--config <absolute-path>]
  [--verbose] [--progress]
```

A working-tree review replaces head/comparison:

```text
redline review --repository <absolute-path> --base <revision>
  --worktree <staged|unstaged|all> [--untracked]
  [--output <new-absolute-path>] [--config <absolute-path>]
  [--verbose] [--progress]
```

| Option                               | Required/default                           | Meaning                                                                                                         |
| ------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `--repository <absolute-path>`       | Required                                   | Non-bare Git worktree to capture                                                                                |
| `--base <revision>`                  | Required, no default                       | Base revision available locally                                                                                 |
| `--head <revision>`                  | Required for committed mode                | Committed head revision available locally                                                                       |
| `--comparison <direct\|merge-base>`  | Required for committed mode, no default    | `direct` compares base/head trees; `merge-base` compares their common ancestor to head                          |
| `--worktree <staged\|unstaged\|all>` | Alternative to head/comparison, no default | `staged` snapshots the index; `unstaged` compares working tree against index; `all` combines both               |
| `--untracked`                        | Off                                        | Include eligible untracked files with `unstaged` or `all` only                                                  |
| `--config <absolute-path>`           | Optional flag, required file               | Override `~/.config/redline/redline.json` without fallback                                                      |
| `--output <absolute-path>`           | Optional, unique home-state directory      | Override the generated destination with a new directory outside the canonical repository; its parent must exist |
| `--verbose`                          | Off                                        | Expand final terminal inventories, attempts and full model context                                              |
| `--progress`                         | Off, no alias                              | Show live stderr lifecycle/progress display                                                                     |

`--head` or `--comparison` combined with `--worktree` fails. `--untracked` fails
with committed or staged selection. Relative repository/output paths fail
preflight. No target, base or comparison is guessed. No history is
fetched. See [Select changes](../guides/select-changes.md) for executable examples
and eligibility limits.

Without `--output`, each invocation selects
`~/.local/state/redline/reviews/review-<timestamp>-<unique-id>`. The timestamp is
UTC and the unique ID keeps repeated runs separate. Redline creates missing
parents with private permissions where supported. Home selection uses `HOME` on
Unix or `USERPROFILE` on Windows, not `XDG_STATE_HOME`; an absent or relative home
fails preflight with exit `2`. An explicit `--output` does not require a home
when an explicit configuration path is also supplied. Repository-owned output,
including a parent symlink into the repository, is rejected. The terminal report
shows the selected output directory.

## Configuration and disclosure

The selected private file must be outside the canonical reviewed repository.
The default uses `HOME` on Unix or `USERPROFILE` on Windows. The loader does not
use `XDG_CONFIG_HOME`, repository/parent discovery, legacy flag migration or
credentials from unselected environment variables. A failed explicit file has no fallback. See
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
