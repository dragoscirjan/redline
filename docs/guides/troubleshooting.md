# Troubleshooting

Retain the failed run before changing anything. Use the safe CLI error code,
`warmup.json`, `reviews/<fileId>.json` and saved Markdown when present. Do not send
private configuration, source, credential values or raw provider payloads with a
support request. See [artifact diagnostics](../reference/artifacts.md#attempt-diagnostics)
for field definitions.

## Installed command has different capabilities

Run `redline status --json` and check which command your shell resolves. The
documented runtime reports `phase: "local-review"` and `review: "local-git"`.
Compare the installed distribution with the next-release availability notice in
[installation](../get-started/index.md). The published `1.2.2` runtime does not
provide this interface. Status makes no model calls and does not check keys.

## Preflight rejection

Preflight exits `2` before capture, tool connections or model calls. The CLI names
a code, stage and field. Numeric errors can include the configured finite number
and allowed range, without echoing arbitrary input. For example:

```text
redline: config-token-budget-conflict
  stage: configuration
  field: model.controls.maxOutputTokens
  related field: run.maxOutputTokens
  allowed: 1..100000
  expected: integer
  configured: 409600
```

This means the selected per-request cap exceeds your selected whole-run cap.
Choose consistent values in private configuration. Redline does not clamp the
request, infer a provider maximum or disable reasoning. Raising tokens does not
raise call counts, bytes or deadlines. See [Models and budgets](./models-and-budgets.md).

| Code                                                      | Recovery                                                                                                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config-file-not-found`                                   | Run `redline init`, or pass `--config` with an existing absolute path. There is no fallback from a failed explicit path.                                        |
| `config-init-input-required`                              | Supply `--model`. For local setup, also supply `--endpoint`. Account-specific hosted providers need a complete endpoint with no unresolved placeholders.        |
| `config-provider-api-unavailable`                         | Choose an available provider or explicitly configure a compatible endpoint and protocol. Unsupported protocols are not enabled by selecting a provider.         |
| `config-home-unavailable`                                 | Supply an absolute `HOME` on Unix or `USERPROFILE` on Windows, or select an explicit configuration path.                                                        |
| `config-absolute-path-required`                           | Use an absolute configuration path.                                                                                                                             |
| `config-location-denied`                                  | Move private configuration outside the canonical reviewed repository, including symlink resolution.                                                             |
| `config-file-unreadable`                                  | Check regular-file readability and the 1 MiB configuration limit without sharing its contents.                                                                  |
| `config-json-invalid`                                     | Correct JSON syntax in the selected file.                                                                                                                       |
| `config-invalid-value`                                    | Correct the named field, structure or unknown key. Explicit `null` does not mean use the default.                                                               |
| `config-value-out-of-range`                               | Use the reported safe-integer range. Most counts are positive; only documented zero values are allowed.                                                         |
| `config-credential-unavailable`                           | Set the exact selected environment reference privately. Other credential variables are not read automatically.                                                  |
| `config-credential-metadata-conflict`                     | A credential conflicts with fixed artifact metadata/redaction literals. Use an appropriate separately selected credential, not weakened redaction.              |
| `config-driver-unavailable`                               | Use `driver: "openai"` with the documented Chat Completions or Responses protocol.                                                                              |
| `config-unsupported-control`                              | Match the selected protocol, capability declarations and controls. JSON-object profile output requires Chat plus declared `jsonObject` on the configured model. |
| `config-repository-unavailable`                           | Check that the selected repository is an accessible non-bare Git worktree.                                                                                      |
| `config-path-unavailable`, `config-tool-execution-denied` | Check an approved stdio executable/cwd exists outside the reviewed repository. Do not point it at contributed scripts.                                          |
| `argument-*`                                              | Read `review --help`; provide absolute repository/output paths and a compatible target selection.                                                               |

These diagnostics need neither `--verbose` nor `--progress`. They do not print
raw filesystem messages, stack traces or arbitrary configuration values.

## Capture fails or the output path is rejected

The output must be a new absolute directory outside the canonical repository,
with an existing writable parent. Reusing an existing output passes argument
parsing but fails capture with exit `1`. Pick a new destination; do not delete
old artifacts merely to repeat a command.

Check that referenced commits and the merge base are available locally. Redline
does not fetch history. Resolve unmerged index entries, stage intent-to-add files
and materialize sparse/skip-worktree entries. Stop concurrent edits if capture
cannot establish consistency. See [Select changes](./select-changes.md).

Source-size, byte and inventory limits can cause failure or explicit source
omissions. Do not treat omitted changed source as reviewed. Symlink targets and
submodule contents are not followed. Inspect capture coverage rather than
expanding access or running reviewed code.

## Warmup blocks file reviews

Read `<output>/warmup.json` when it exists. `ready` is permission for the local
application to continue within the same capture and budget, not proof of complete
review coverage. Required tool/index failures block; optional absence warns.
A listed tool is not an observed successful probe or query.

`Warmup model response rejected: invalid-response` means a rejected provider
envelope or native message shape. `output-schema` means malformed JSON or a
schema mismatch. `Warmup model request failed: <code>` is a different request
failure. Older `invalid-output` records cannot distinguish those causes. Do not
infer a missing-MCP problem or provider-specific cause from that old label.

Correct the specific binding, capability or approved operation. Do not turn off
selected reasoning, change endpoints or increase spend as an automatic repair.
A warmup failure may produce review diagnostics without a root warmup report;
missing that report alone does not establish an artifact-write failure.

## Files are omitted or model output is rejected

Read `attempts[].failure.stage` and `code` in the affected file record. Examples:

| Diagnostic                           | Meaning and action                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `model-timeout`                      | A model request exceeded its effective deadline. Compare the binding timeout and remaining run time before authorizing a change.                 |
| `nativeFinish: "length"`             | Chat reports truncation. Inspect token and byte budgets; do not assume all schema errors are truncation.                                         |
| `model-output-schema`                | JSON syntax or required document structure failed. Inspect `rejection`/`rejections` for the actual rule and missing field.                       |
| `candidate-schema-invalid`           | Candidate fields do not match the finding contract. It is not a validated finding.                                                               |
| `candidate-rejected`                 | Source validation or mixed candidate checks remain unresolved. Read the recorded rejection codes.                                                |
| `conversation-tool` with `tool.code` | A dispatched tool failed. For example, `capture_read_file` with `invalid-line-range` identifies a rejected range. Older records may lack detail. |

Portable JSON must not have Markdown fences. For a supporting Chat model, you can
explicitly select [native JSON-object output](./models-and-budgets.md#select-native-json-object-output)
before a new run. That mode still requires every local schema field and all
source checks. It is not a fallback or a schema repair.

For `capture_read_file`, `source-not-captured` means the model requested a
path outside the captured file list. Redline can ask the model to use an
available path instead. Unsafe paths, missing required files, and lost or
modified captured files block that review. Redline never reads the live
checkout to fill the gap.
Check [capture limits](./select-changes.md) if a changed file is missing.

An argument error in a native tool call rejects the entire batch before any
call runs. Redline asks the model to correct the tool arguments, not to put
them in the final review document. If the correction ends in `json-syntax`,
the new response was not valid JSON. Redline does not repair it or mark the
file as reviewed.

At most one corrective continuation per file uses the same native history and
existing attempt/run allowance. Transport retries also consume that allowance.
Credential-bearing or unavailable history, missing required source, exhausted
budgets and failed integrity checks remain blocking. A tool-call finish reason
alone does not establish model quality. Do not infer exact causes that were not
recorded in an older artifact.

## Budgets stop a run

All stages and concurrent files share one run allowance. Warmup consumes work
before file review; each file needs at least one model call, with additional turns
for tools, retries or correction. A request reserves its full selected output cap
before dispatch; unknown usage keeps that reservation. This can stop later work
even when reported token usage is unavailable.

Inspect usage, omissions and deadlines, then decide whether a smaller input or a
separately approved larger [budget](./models-and-budgets.md#size-the-run-budget-for-the-target)
is appropriate. Limits are not a completion or price guarantee. Never increase
spend merely to hide incomplete coverage.

## Reports exist but the run failed

JSON is written before Markdown; provenance is written last. A later write or
presentation failure can leave completed files behind while execution fails.
A partial set is not a complete review. Keep it private for diagnosis, correct
permissions or storage, and choose a new output directory.

SIGINT/SIGTERM cancellation reaches owned model/tool work. Exit `130`, or an early
capture failure, can leave no final review report. Retained capture or warmup
data does not imply a completed review. Do not assume a cancelled provider request
was free or never processed.

## Exit zero but findings or a blocked verdict remain

Exit `0` describes completed execution, not a clean verdict or merge authority.
Read [coverage, limitations and findings](./results.md). Source validation does
not independently verify a diagnosis. Supplied fixes are unapplied and unverified.

## Docker or MCP permission failures

Use the [Docker mount and network checklist](./docker.md#approve-mounts-credentials-and-egress)
and [MCP guide](./mcp.md). A host executable path or loopback endpoint can mean
something different inside a container. Do not add a socket, privileged mode,
host networking or broad credential mounts. Missing optional tools warn; missing
required capability must not become a complete clean review.
