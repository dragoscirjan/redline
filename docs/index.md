# Run a local Git review

Review a committed or working-tree change and write validated JSON and Markdown without changing the source checkout. This guide describes the current unreleased checkout, not a claim about the published npm package.

## Prepare the checkout and approve disclosure

For installation outside the checkout or container acceptance, start with the [CLI/Docker candidate guide](./cli-docker-candidate.md). The configuration, review arguments and artifact contracts below also apply to the installed commands.

Use the [approved contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development), with the pinned Node/Bun and pnpm dependencies. Build before selecting Node:

```sh
mise run build
node bin/redline.mjs status --json
```

The status includes `phase: "local-review"`, `review: "local-git"`, and `publication: "not-implemented"`. Status does not contact a model or inspect review inputs. Bun can run source directly with `REDLINE_ENV=bun mise exec -- bun bin/redline.mjs status --json`. Use Mise to select the pinned Bun 1.4.4. A global Bun 1.3.13 reproduced an internal Git-stream error during configuration loading; it is not acceptance evidence for the pinned runtime.

Before running a review, approve sending captured source to the selected model. Model calls can incur charges. Configured MCP connections are a separate disclosure and permission decision. Bare local execution is unsandboxed. MCP tools can access files, networks or commands under their configured host permissions. Redline does not run reviewed builds or scripts itself.

The minimal example below has no external MCP connections. It still gives the model read-only captured-source tools within the configured review budget. Do not select publication credentials as model or tool credentials.

## Create private configuration

Choose configuration and output paths outside the canonical reviewed repository. For example, create private parent directories under your home directory:

```sh
mkdir -p -m 700 "$HOME/.config/redline" "$HOME/.local/state/redline/reviews"
```

Create `$HOME/.config/redline/redline.json` with the following content. Replace `YOUR_MODEL_ID` with your selected Chat Completions model. This example declares tool support and high reasoning effort. Confirm that your model supports those controls, or change the capability declaration and controls to match your selected profile. The declaration is not a live-provider compatibility claim.

```json
{
  "bindings": [
    {
      "id": "local-review",
      "driver": "openai",
      "protocol": "openai-chat-completions",
      "provider": "openai",
      "baseURL": "https://api.openai.com/v1",
      "model": "YOUR_MODEL_ID",
      "credential": { "kind": "api-key", "reference": "REDLINE_MODEL_KEY" },
      "capabilities": {
        "tools": true,
        "strictJson": false,
        "temperature": false,
        "reasoningEfforts": ["high"],
        "reasoningSummaries": []
      },
      "controls": { "reasoning": { "effort": "high" } }
    }
  ],
  "roles": { "warmup": "local-review", "review": "local-review" }
}
```

Only `bindings` and `roles` are required at the root. Keep each binding's model, endpoint, credential reference and capabilities explicit. Redline merges the loaded configuration over internal defaults, then validates the result. Nested objects merge by field; arrays replace rather than concatenate. Omitted values use defaults, but explicit invalid values, including `null`, and unknown settings fail. Reasoning and temperature have no implicit selection.

Without `--config`, local reviews load `~/.config/redline/redline.json`. The home comes from `HOME` on Unix or `USERPROFILE` on Windows. An explicit `--config <absolute-path>` overrides that default, with no fallback if the selected file fails. Redline does not search the current directory, reviewed repository, parent directories or `XDG_CONFIG_HOME`. Both default and explicit configuration must remain outside the canonical reviewed repository.

A missing selected file exits `2` with a configuration-file hint before any model/MCP work. Redline does not create the file or rename an existing `openrouter.json` or `review.json`. Save your private configuration yourself; you can omit defaultable settings. Legacy flag migration and ambient SDK credential lookup remain disabled. Binding IDs explicitly select the warmup and review roles. Credentials remain isolated per selected binding and MCP connection. Reasoning controls are never forced off.

In Bash, read the selected credential without putting it into command history or command arguments:

```bash
read -r -s -p "Model API key: " REDLINE_MODEL_KEY
export REDLINE_MODEL_KEY
printf '\n'
```

The reference names this exact environment variable. Redline selects only declared references, not every variable in the environment. For OpenRouter Chat settings and the supported reasoning metadata, see [OpenRouter compatibility](./model-drivers.md#openrouter-chat-compatibility).

### Select native JSON-object output

The optional root `outputMode` defaults to `"portable-json"`, which asks for raw JSON through a schema instruction but does not set a native response format. For a Chat endpoint/model that supports native JSON-object output, explicitly set root `"outputMode": "json-object"` and add `"jsonObject": true` inside the `capabilities` of every selected warmup/review binding. The same selection applies to warmup and every file-review turn. Unsupported declarations fail before calls; there is no silent fallback.

This mode sends Chat `response_format: { "type": "json_object" }` and still validates the complete local schema and captured-source evidence. It does not imply native strict-schema enforcement. It does not strip Markdown fences or repair invalid output. Keep the existing `strictJson` capability and reasoning controls unchanged unless separately selecting different supported controls. Responses is not supported for this profile mode.

A `model-output-schema` failure can therefore contain valid JSON with missing required fields, such as `impactAnalysis` or the review document envelope. The saved attempt's `rejections` list identifies missing properties. One corrective continuation shares the configured per-file attempts; repeated missing fields remain an incomplete review. More output tokens do not enforce field presence, and local validation never inserts missing review content. A completed review may omit `reason` or supply an empty string; an omitted review still requires a nonempty reason, enforced by the authoritative document parser.

### Size the run budget for the target

Omitted sections and fields use these defaults. Override only the fields you need.

| Setting                                                          | Default                           |
| ---------------------------------------------------------------- | --------------------------------- |
| `version`, `profile`, `outputMode`                               | `1`, `"local"`, `"portable-json"` |
| `run.timeoutMs`                                                  | `120000`                          |
| `run.maxModelCalls`, `run.maxToolCalls`                          | `20`, `50`                        |
| `run.maxOutputTokens`                                            | `20000`                           |
| `run.maxRequestBytes`, `run.maxResponseBytes`                    | `16777216` each                   |
| `run.maxConversationBytes`                                       | `2097152`                         |
| `bindings[].controls.maxOutputTokens`                            | `4096`                            |
| `bindings[].controls.limits.timeoutMs`                           | `30000`                           |
| `bindings[].controls.limits.maxRequestBytes`, `maxResponseBytes` | `1048576` each                    |
| `review.findingScope`, `review.concurrency`                      | `"defects"`, `1`                  |
| `review.maxAttempts`, `review.timeoutIncrementMs`                | `2`, `1000`                       |
| `mcp`                                                            | `[]`, no external connections     |
| `warmup.components`, `warmup.indexing`                           | `{}`, `{ "mode": "disabled" }`    |

For example, adding `"run": { "timeoutMs": 600000 }` changes only the run deadline. Adding `"controls": { "limits": { "timeoutMs": 60000 } }` inside a binding changes only that binding's request deadline. Other defaults remain in effect. Explicit controls still undergo capability and budget checks; a binding's output-token limit cannot exceed the run's output-token budget.

You choose the execution budgets. Redline does not impose extra ceilings on configured timeouts, call counts, token or byte budgets, review concurrency, retry attempts or retry timeout increments. Values must be positive safe integers up to `Number.MAX_SAFE_INTEGER`; `run.maxToolCalls` and `review.timeoutIncrementMs` also permit zero. Schema/source validation and publication safeguards are separate and unchanged.

`run.timeoutMs` covers the whole review. `bindings[].controls.limits.timeoutMs` covers each model request, including requests to slow local models. For example, set the review binding's request timeout to `3000000` for 50 minutes and the run timeout to `6000000` for 100 minutes. The request timeout is no longer capped at two minutes. The effective retry timeout adds your selected increment but cannot exceed the remaining run time. Provider, proxy or platform networking failures can still interrupt a request.

MCP connections are acquired once and shared across warmup and file-review model calls. Redline does not impose a separate MCP lifetime, call quota or transport-byte cap. Captured-source tools use that same client without launching a server. Configured overall run budgets and model-request limits still apply. The old binding fields `toolTimeoutMs` and `maxToolResultBytes` are optional compatibility inputs and no longer impose tool-specific limits. See [MCP lifecycle and resource use](./mcp.md#share-connections-for-the-review).

Each file needs at least one model call, plus warmup. Tool continuations and retries spend more calls. A 25-file target cannot complete with `run.maxModelCalls: 20`; its minimum is 26 calls before any tool follow-up or retry.

An explicitly approved bounded batch profile can use `run.maxModelCalls: 100`, `run.maxOutputTokens: 100000` and `run.timeoutMs: 600000`, while preserving the other configured limits. These are ceilings, not a completion or price guarantee. Increasing them permits more paid work and needs the operator's approval. A deterministic 25-file fixture completes within that profile; it does not prove live review quality, timing or worst-case token use. See the [contract](./local-review-contract.md) and [native binding rules](./model-drivers.md#binding-and-capability-rules) for other profiles. For OpenAI Responses, select `openai-responses` and declare only supported reasoning summaries.

## Review committed revisions

Replace `/absolute/path/to/repository` with the repository you want to review. The `HEAD~1` example requires two available commits. Choose a new output directory; its parent must exist. Redline refuses existing output rather than overwriting it.

This command sends source to the configured model and can incur charges:

```sh
node bin/redline.mjs review \
  --repository /absolute/path/to/repository \
  --base HEAD~1 --head HEAD --comparison direct \
  --output "$HOME/.local/state/redline/reviews/first-review"
```

The command uses the default private `redline.json`. To select another trusted file, add `--config /absolute/path/to/config.json`.

Use `--comparison merge-base` to compare against the resolved merge base. Redline does not fetch missing history. Use `REDLINE_ENV=bun mise exec -- bun bin/redline.mjs review` with the same arguments for the pinned Bun. `redline-review` accepts the same arguments without the `review` subcommand.

The command prints the unsandboxed-execution warning before capture/model work. It then prints execution status and the artifact directory. A `completed` status does not mean there are no findings or that the verdict is mergeable.

Add `--progress` to show live CLI progress. It is off by default and has no alias. Progress goes to stderr; the final report stays on stdout. Interactive stderr uses a compact two-row Ora display, not a scrolling file log. The spinner names an actually active file and shows how many other files are active when reviews overlap. The row below it shows queued and running markers, then filled green, red or yellow markers for clean, finding-bearing or omitted files. Its processed count includes omissions, not just successful reviews. Long strips end with an ellipsis; the count still covers the full eligible inventory. `NO_COLOR` uses distinct plain markers. Very narrow terminals use clipped lifecycle lines instead of animation. Redirected stderr or `TERM=dumb` uses plain lifecycle lines without per-file messages, ANSI animation or carriage returns. Events identify actual capture, warmup, file-review and artifact-writing steps. Markers follow the captured eligible-file plan, actual worker starts and recorded `clean`, `findings` or `omitted` outcomes. They do not use percentages or inferred model text. Displayed paths are sanitized and selected credentials are redacted. Interactive lines are clipped to terminal width; saved artifacts retain their full text. Rendering stops on success, failure and cancellation. The flag does not change review execution or results, and it does not affect GitHub or other forge formatting.

## Review a working-tree snapshot

Replace `--head HEAD --comparison direct` with `--worktree staged`, `--worktree unstaged`, or `--worktree all`. Set `--base HEAD` for changes against the current commit. Add `--untracked` only when you want eligible untracked files included in `unstaged` or `all` mode. It is invalid with `staged` or a committed target.

Capture preserves the source index and working tree. Concurrent changes during capture can cause explicit consistency failure. Changes made to the original checkout after capture do not change the review's captured bytes. See [capture selections and exclusions](./capture.md#select-working-tree-changes).

## Inspect the result

The default terminal view focuses on validated findings, evidence and supplied fix diffs, followed by recorded limitation reasons. It keeps the status header, coverage/omission/finding totals, verdict and `Reports` footer. It does not list every clean, omitted or excluded file. Omissions and rejected candidates are grouped by their recorded reasons, with counts and at most eight reason groups per category. Further groups remain in the reports. Known budget codes get readable labels; a generic failure stays explicit when no more specific diagnostic was recorded. Missing changed-symbol attestation and disabled verification include their recorded explanations. Incomplete results remain explicit; zero findings does not mean a clean review.

Add `--verbose` when starting a review to include omitted/excluded path inventories, per-file omission reasons, attempt diagnostics, full model-impact notes and selected-query observations in the terminal. The flag changes presentation only, not model calls, review settings, findings, omissions or exit-code mapping. Invoking `review` still performs a new review and can incur charges. Do not start another paid review merely to expand old notes; open its saved Markdown or JSON instead.

TTY output uses Chalk status badges, cyan headings and totals, verdict colors and highlighted warning notices. Supplied fix diffs color additions green and removals red; they remain explicitly unapplied and unverified. Redirected output contains no color or progress animation. `NO_COLOR` or `TERM=dumb` disables color. Wrapping preserves grapheme clusters, measures terminal cells and maintains indentation for wrapped paths and notes. A glyph wider than the available line becomes `?` in terminal output; saved artifacts keep the full text.

The deterministic clean loopback fixture produces this summary:

```text
REDLINE  COMPLETED
────────────────────────────────────────────────────────────
Reviewed  1 / 1   Omitted  0   Findings  0
Verdict   Mergeable
```

`completed` describes execution, not permission to merge. A completed review with a source-validated defect can have a `blocked` verdict. Incomplete reviews report omitted files and limitations instead of claiming a clean result.

Open `<output>/reviews/review.md` for the saved Markdown report. It starts with an outcome/coverage summary, findings and a file-status table. Recorded limitations remain visible. Expand the model-reported context section for the full per-file notes and query observations. The per-file Markdown reports keep their own findings and model context. Evidence, proposed diffs when available, and quoted fix prompts remain included. Proposed changes are not applied or independently test-verified. `<output>/reviews/review.json` remains the authoritative machine-readable result. Core validates schema, identity, coverage and finding evidence, then redacts selected credentials before issuing the immutable presentation projection. Formatters cannot accept raw model output or a parsed JSON object.

| Path                                 | Contents                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| `capture.json`, `source/`, `bundle/` | Immutable Git identity, captured source, authoritative manifest, patches and base files. |
| `bundle/warmup.json`                 | Validated warmup diagnostics when that stage can persist them.                           |
| `warmup.json`                        | The run-root copy of completed warmup diagnostics.                                       |
| `reviews/<fileId>.json` and `.md`    | Version-6 file records, attempts, rejected candidates and remediation guidance.          |
| `reviews/summary.json` and `.md`     | Version-4 execution summary and Markdown projection.                                     |
| `reviews/review.json` and `.md`      | Version-4 aggregate review, coverage, verdict and synthesis.                             |
| `reviews/provenance.json`            | Version-1 inventory of authoritative capture, bundle, source and aggregate review bytes. |

After report writing succeeds, the `Reports` footer shows the Markdown and authoritative JSON paths plus `Provenance SHA-256: <digest>`. The full digest remains visible, with wrapping when a narrow terminal cannot fit it. The writer hashes regular capture files, including binary source, under byte/file limits and writes the manifest last. Retain the printed digest outside the artifact through a trusted channel. Its presence does not authorize publication, and calculating a new digest from untrusted input does not establish provenance. Replay/publication commands remain unavailable. The [approved replay/publication contract](./replay-publication-contract.md) separates the implemented manifest foundation from that remaining work.

Findings require both endpoints on changed diff lines and byte-identical start-line evidence. Supporting evidence must resolve from captured base/head source. Graph references require action-produced provenance; this local integration supplies no indexed graph facts, so graph-only provenance cannot become a validated finding. Configured MCP tools can still help the model discover source candidates. Static-head fallback supplies bounded literal-import candidates, not an exhaustive dependency graph or proof that missing callers/tests do not exist.

Each direct-runtime candidate also includes the existing `impactAnalysis` metadata, even on clean files. Core keeps it separate from the unchanged v4 finding document, revalidates caller citations against captured head source, and records successful per-file selected-indexer queries. A checked indexed-impact claim without such a query becomes partial. These are model-reported impact notes, not an exhaustive or independently verified caller inventory.

The finding criteria are unchanged in prompt version 13. Source validation is not independent semantic verification. A source-validated defect can produce a blocked verdict while execution still completes successfully. Result-cache reuse and independent candidate/fix verification are disabled.

| Exit code | Meaning                                                            |
| --------- | ------------------------------------------------------------------ |
| `0`       | Completed review, with or without findings. Read the verdict.      |
| `1`       | Incomplete, failed, deadline-exhausted, or artifact-write failure. |
| `2`       | Invalid arguments or trusted configuration.                        |
| `130`     | Cancelled.                                                         |

New runs write the versions listed above. Existing saved artifacts are not rewritten. Older generic failure records cannot establish a provider failure, truncation or timeout after the fact.

Each file record includes bounded per-attempt diagnostics. Read `failure.stage` and `failure.code` for the responsible boundary, plus `failure.httpStatus` when a provider supplied one. `timeoutMs` is the effective configured request timeout, including the existing retry increment and remaining-run clamp. It is `null` if the attempt stopped before configuring a model request. `elapsedMs` measures the attempt, including source loading and local validation. Token usage totals the attempt's model turns. An unavailable value is `null`, not zero. `nativeFinish` records an allowlisted native finish reason when available. Chat `length` identifies truncation; `model-timeout` identifies a request timeout; `model-output-schema` identifies malformed JSON or a schema failure. `candidate-schema-invalid` identifies malformed candidate fields. `candidate-rejected` identifies unresolved source validation or mixed candidate rejections. Raw provider errors and unrestricted model payloads are not diagnostic artifacts.

For native-response and output-schema failures, inspect optional `failure.rejection`. Its `subcode` identifies the rejected rule. For example, `native-unexpected-field` at `/choices/0/message` identifies a rejected Chat message field without copying that field's name or value. `json-syntax` distinguishes malformed JSON from `json-schema`; Zod schema failures include `schemaPath`, `keyword` and a safe instance `path`. Missing required fields also name the trusted-schema `missingProperty`. Optional `failure.rejections` contains at most eight safe issues; `failure.rejection` remains the first issue for compatibility. An empty path means the root value. Arbitrary map keys are masked as `*`, and unsafe or oversized paths are omitted. These optional fields extend the current unreleased version-4 review and version-6 file records. Records without them still parse; their exact rejection cannot be reconstructed. A `tool_calls` finish reason alone does not establish a model-quality problem.

The default CLI omission summary shows recorded missing-field paths or the first schema rejection rule instead of only a generic schema-failure label. The saved Markdown reports and verbose CLI view explain attempts, rejection details, timing, output tokens and native finish reasons. Optional `attempt.kind` distinguishes `initial`, `correction` and `retry`. A correction continues the same binding-local conversation with its native history, tool results and rejected answer, rather than restarting the review. Bounded feedback identifies failed rules and missing fields. Whole-document shape and file-identity corrections finalize without offered tools, while retaining native history and prior tool results. Tool-argument repairs and candidate/evidence reinspection retain their tools. Invalid offered-tool arguments receive fixed error results without executing any call in the rejected batch. Corrections must pass the same schema and authoritative-source checks; unsupported candidates may be withdrawn. An optional `suggestedChange` without a replacement must be omitted, not invented.

Each file gets at most one corrective continuation. It consumes the existing per-file attempt allowance and the same model-call, token, byte and elapsed-time budgets. Transport failures remain separately classified retries within the existing allowance. No second correction or fresh review starts after correction exhaustion. Missing required source and unsafe or unavailable native history prevent correction. Credential-bearing history is rejected, not modified or replayed. `retryable: true` identifies eligibility, not permission to increase any limit or disable selected reasoning.

Oversized unrelated context remains a visible limitation but does not prevent completion of required file reviews. Missing required changed-file source or evidence, unfinished required reviews and unresolved candidate validation still block completion. Capture source-size limits remain in force. See [capture omission accounting](./capture.md#inspect-artifacts).

Retries, warmup and file conversations share one allowance. Concurrency never creates a fresh per-file budget. The application reserves up to 10% of the original timeout, capped at one second, for finalization. It does not extend the deadline. The writer uses bounded, create-only files and saves authoritative JSON before Markdown. A write or later presentation failure fails execution and does not erase completed artifacts. A partial set of artifacts is not a completed review; choose a new output directory after correcting the failure. Cancellation or an early capture failure can prevent final review artifacts; retained capture/diagnostics are not a completed review.

If warmup rejects a response before file review, the CLI now names the safe rejection code. `invalid-response` means a rejected provider envelope/native message shape; `output-schema` means malformed JSON or a schema mismatch. Read `<output>/warmup.json`. An older `invalid-output` report does not distinguish those causes. See [warmup recovery](./warmup.md#read-and-display-the-report) for diagnostic limits.

If required tools, source, candidate validation or warmup fail, do not interpret an empty findings array as clean. Read omissions, rejected candidates and required limitations. Fix configuration/source availability and choose a new output directory for another run.

### Diagnose a preflight rejection

Preflight failures exit with code `2` before the unsandboxed warning, capture, tool connections or model calls. The CLI reports a safe error code, stage and field. Numeric validation failures also show the allowed integer range and the configured value when it is a finite number. For example, a request cap of `409600` conflicts with an owner-selected whole-run cap of `100000`:

```text
redline: config-token-budget-conflict
  stage: configuration
  field: bindings[0].controls.maxOutputTokens
  related field: run.maxOutputTokens
  allowed: 1..100000
  expected: integer
  configured: 409600
```

You choose both `bindings[].controls.maxOutputTokens` and `run.maxOutputTokens`. Example/default values are recommendations, not validation ceilings. Redline has no fixed per-request or whole-run token-policy ceiling. Counts must be positive safe integers, no larger than `Number.MAX_SAFE_INTEGER`, so accounting remains exact. A selected request cap greater than your whole-run cap fails preflight. Unused bindings do not impose that cross-budget restriction.

Redline sends each selected request cap unchanged and preserves your reasoning controls. It does not silently clamp the cap, guess a model-specific maximum or add provider-discovery calls. The provider may reject an unsupported value. Raising a token cap does not raise byte limits, request/run timeouts, call limits or concurrency.

Warmup, reviews, retries and concurrent calls share the run allowance. A request reserves its full selected cap before dispatch; only known unused output tokens are refunded. Unknown usage keeps the reservation. There is no requirement to fund every possible future request at its maximum before starting a run. A request that cannot reserve its cap does not start. Unsafe or unrepresentable accounting fails rather than rounding totals or granting further work.

`config-json-invalid` identifies malformed configuration JSON. `config-invalid-value` names the containing field for an unsupported value, unknown key or invalid structure without echoing the input. `config-credential-unavailable` names the credential-reference field, not the environment variable or its value. `config-location-denied` means the configuration resolves inside the reviewed repository. Missing files retain the instructions to create the private default or pass `--config`. Argument errors use `argument-*` codes and identify the flag without echoing its value.

These diagnostics are always available. They do not require `--verbose` or `--progress`. They do not print arbitrary configuration values, credential values, filesystem error text, stack traces or raw payloads. Correct the named field in your trusted configuration. Limits and security checks remain enforced.

## Verify without paid calls

From the approved checkout, run:

```sh
mise run validate
```

The tests use temporary Git repositories, actual SDK/MCP loopbacks and offline-installed Node/Bun packages. They cover command-to-artifact behavior, terminal/Markdown snapshots, GitHub body formatting without transport, control-character filtering, native API differences, selected credentials, partial coverage, retries, deadlines, captured-byte validation and source immutability. They do not prove live-provider quality, billing behavior, mixed-SDK acceptance, Docker execution, forge/editor use, or usability with actual users. The [candidate guide](./cli-docker-candidate.md#run-deterministic-docker-acceptance) describes the separately approved, network-disabled Docker build/run checks.

RPC, publication, other native SDK families, Pi Durable and production automation remain unavailable. Local validation does not authorize publication or release.
