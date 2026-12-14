# Configuration reference

Redline loads one trusted private JSON file. For a
complete copyable starting example, use [Connect a model](../get-started/configuration.md).
This reference describes settings, not credential values. Never read or share a
private credential file to diagnose a schema.

## File selection and precedence

1. `--config <absolute-path>` selects one complete file with no fallback on failure.
   If repeated, its last value selects the file. Multiple files never merge.
2. Without the flag, select `~/.config/redline/redline.json` using `HOME` on Unix
   or `USERPROFILE` on Windows. The selected home must be absolute.
3. Merge the loaded JSON over internal defaults. Nested objects merge by field;
   arrays replace rather than concatenate.
4. Validate the merged value and resolve only selected credential references.

The loader does not search the current directory, repository, parents or
`XDG_CONFIG_HOME`. It does not create missing files, rename old configuration,
map legacy flags or read credentials you have not explicitly selected. Both explicit and default
files must resolve outside the canonical reviewed repository. Configuration must
be readable bounded text, at most 1 MiB. Symlink/path containment checks still
apply. Missing selected files exit `2` before any model/MCP work.

Only `model` is required at the root. Omission uses defaults;
explicit invalid values, including `null`, and unknown settings fail.

## Quantity values

The next-release source candidate for [issue #322](https://github.com/dragoscirjan/redline/issues/322)
accepts readable quantity strings as well as JSON numbers. Published
`@dragoscirjan/redline@1.2.2` does not provide this format.

Numeric durations are milliseconds; numeric sizes are bytes. Counts are decimal.
Strings are normalized before the existing safe-integer, minimum and shared-budget
checks. Fractions are allowed only when the converted result is an integer.
For example, `"1.5s"` is 1500 milliseconds and `"0.5KiB"` is 512 bytes;
`"0.1ms"` and `"0.1B"` fail. Values are not rounded to fit a limit.

- Durations apply to `run.timeout`, `review.timeoutIncrement`, and
  `model.controls.limits.timeout` and `toolTimeout`. Use units such as `ms`, `s`,
  `m`, `h` and `d`, including compound values such as `"1m30s"`. Parsing can
  ignore text around recognized durations. Use explicit numeric-unit values,
  not prose, to avoid an unintended result. A unitless duration string uses
  milliseconds.
- Byte sizes apply to `run.maxRequest`, `run.maxResponse`, `run.maxConversation`,
  and `model.controls.limits.maxRequest`, `maxResponse` and `maxToolResult`.
  Decimal units include `kB`, `MB` and `GB`; binary units include `KiB`, `MiB`
  and `GiB`. Casing is strict: `"1MB"` is 1000000 bytes, `"1MiB"` is 1048576
  bytes, and `"1Mb"` fails. Bits are not supported. The trailing `B` is optional;
  use it in examples to make byte quantities explicit.
- Abbreviated counts apply to `run.maxModelCalls`, `run.maxToolCalls`,
  `run.maxOutputTokens`, `model.controls.maxOutputTokens`, `review.concurrency`
  and `review.maxAttempts`. The suffixes `k`/`K`, `m`/`M`, `b`/`B` or `g`/`G`,
  and `t`/`T` mean thousand, million, billion and trillion. For example,
  `"20k"` is 20000 and `"1m"` is 1000000. In a duration field, `"1m"` means
  one minute instead. Numeric strings without suffixes are also accepted.

Conversion applies only to these Redline settings. Model IDs, credentials,
MCP arguments and warmup schemas are not reinterpreted. `version` and
`model.controls.temperature` still require their original numeric types.
The compatibility-only `toolTimeout` and `maxToolResult` settings do not gain
new enforcement.

### Rename older quantity keys

Remove the trailing `Ms` or `Bytes` from every old quantity key. For example,
rename `run.timeoutMs` to `run.timeout`, `run.maxConversationBytes` to
`run.maxConversation`, `review.timeoutIncrementMs` to `review.timeoutIncrement`,
and `model.controls.limits.maxRequestBytes` to `model.controls.limits.maxRequest`.
The same rule applies to `maxResponseBytes`, `toolTimeoutMs` and
`maxToolResultBytes` in their corresponding groups.

Old names are rejected, even when the new name is also present. There are no
aliases or automatic migrations. Edit an older JSON file directly before using
`config get` or `config set`, because both commands validate the selected file.
Existing numeric values can remain unchanged. Review-report fields are a
separate contract and retain their unit suffixes.

## Initialize, inspect, and edit

`redline init` and `redline config init` validate and create a minimal
configuration. Guided setup starts with a provider menu, defaulting
to Local model. Provider names and IDs can be filtered as you type. Hosted
providers then offer a searchable model list or a custom-ID option;
local models use an installed model ID entered directly. The credential-variable
prompt follows model selection. No account-specific model discovery occurs.
Required fields and confirmation complete setup. Known hosted providers supply
their default URLs; some also need account-specific connection fields. Local
setup asks for your server's endpoint. Unsupported provider entries are disabled,
and a listed model is not a check of account access or compatibility.
Credential-variable names remain editable. Cancellation saves nothing.

For unattended setup, use `--non-interactive --provider openai --model <id>`, or
`--provider openrouter` for OpenRouter. Local setup instead needs
`--non-interactive --endpoint <url> --model <id>`. An explicit `--endpoint` can
override a hosted preset for a trusted proxy. Neither form calls a model, starts
MCPs, downloads software, or resolves credentials. Local defaults to no-auth Chat;
hosted presets default to named API-key references. Every phase uses the selected
model. Capability declarations are conservative unless explicitly selected. Initialization success
does not establish model availability, compatibility, context size, or quality.

Every existing initialization target is left unchanged, with a warning and exit
`0`. The rule covers explicit and default paths, malformed files, directories,
and symlinks. Concurrent initialization cannot overwrite a file created by
another initializer. If the filesystem cannot safely create the file,
initialization fails without replacing an existing target.

`redline config get [key]` prints JSON with effective defaults; `--stored` selects
only persisted settings. `redline config set <key> <value>` explicitly edits a
setting after full validation. Keys use dots and numeric array indices, such as
`model.model`. Values are JSON, or text when they are not valid JSON. Unknown
settings and invalid edits fail without changing the existing file. Successful
edits atomically replace the selected resolved file without writing unrelated
defaults. Credential references can be inspected without their values being set;
resolved credential values never appear in this output. Stored quantity strings
retain their notation; effective output uses normalized numbers under the new
suffix-free names.

All configuration commands use the same default path or explicit `--config`.
Reviews never initialize a missing default automatically. See the
[CLI reference](./cli.md#configuration-commands) for options and exit behavior.

## Root settings

| Key          | Accepted value                                                |
| ------------ | ------------------------------------------------------------- |
| `version`    | `1`                                                           |
| `profile`    | `"local"`; other CLI profiles unavailable                     |
| `outputMode` | `"portable-json"` or explicitly supported `"json-object"`     |
| `model`      | One explicit model configuration for every review phase       |
| `run`        | Shared run limits listed below                                |
| `review`     | Finding scope, concurrency and attempt settings listed below  |
| `mcp`        | Array of explicitly selected connections, default empty       |
| `warmup`     | Component operations and indexing selection, default disabled |

## Model and credentials {#bindings-and-credentials}

The root `model` object needs these explicit identity fields. Its model, endpoint,
credentials, capabilities and controls apply to all phases; per-phase overrides
and fallback models are unavailable. The old `bindings` and `roles` settings fail
validation rather than selecting a model automatically.

| Field          | Contract                                                                               |
| -------------- | -------------------------------------------------------------------------------------- |
| `id`           | Nonempty identifier used in review provenance, at most 128 characters                  |
| `driver`       | `"openai"` in the active CLI                                                           |
| `protocol`     | `"openai-chat-completions"` or `"openai-responses"`                                    |
| `provider`     | Explicit nonempty service identifier, at most 128 characters; not an API selector      |
| `baseURL`      | Explicit HTTP/HTTPS API root, at most 2,048 characters; no userinfo, query or fragment |
| `model`        | Explicit nonempty model ID, at most 256 characters                                     |
| `credential`   | `{ "kind": "api-key", "reference": "EXACT_ENV_NAME" }` or `{ "kind": "none" }`         |
| `capabilities` | Required declared support record below                                                 |
| `controls`     | Optional request controls; defaultable limits are merged                               |

References must be environment identifiers matching
`[A-Za-z_][A-Za-z0-9_]*`. Resolve credentials only for the configured model
and configured MCP connections. Referenced values must be nonempty, at most
16,384 characters, with no CR, LF or NUL. The file names a reference, not a secret.
A no-credential model sends no authorization header. API-key models send
Bearer authentication to the selected destination only. Redirects fail.

Credentials stay separate for each model and tool connection. Only explicitly
selected references are read. Publication credentials must not be used. Selected
credentials whose representations collide with fixed artifact field names,
literals or the redaction marker fail startup as
`config-credential-metadata-conflict`. This preserves schema-safe redaction, not
an exemption from it.

### Capability fields

| Field                | Required     | Meaning                                                                                       |
| -------------------- | ------------ | --------------------------------------------------------------------------------------------- |
| `tools`              | Yes, boolean | Declared function-tool support                                                                |
| `strictJson`         | Yes, boolean | Required support declaration; does not enable strict-schema output for reviews                |
| `jsonObject`         | No, boolean  | Declared Chat JSON-object support; absent means unsupported                                   |
| `temperature`        | Yes, boolean | Whether an explicit temperature control is supported                                          |
| `reasoningEfforts`   | Yes, array   | Supported values drawn from `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`        |
| `reasoningSummaries` | Yes, array   | Supported values drawn from `auto`, `concise`, `detailed`; summary requests require Responses |

Declarations are trusted assertions, not provider discovery or a model-quality
claim. Unsupported requested controls fail without fallback or reasoning
downgrade. A provider can still reject a declared capability.

### Control fields

| Field                                        | Meaning                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `maxOutputTokens`                            | Positive safe-integer per-request output cap; the model cannot exceed `run.maxOutputTokens` |
| `limits.timeout`                             | Positive safe-integer model-request deadline in milliseconds                                |
| `limits.maxRequest`, `limits.maxResponse`    | Positive safe-integer per-request/response byte bounds                                      |
| `reasoning.effort`                           | Optional explicitly declared effort                                                         |
| `reasoning.summary`                          | Optional explicitly declared Responses summary                                              |
| `temperature`                                | Optional finite number from 0 to 2 with declared support                                    |
| `limits.toolTimeout`, `limits.maxToolResult` | Optional positive safe-integer compatibility inputs; no longer impose tool-specific limits  |

There is no implicit reasoning or temperature selection. Redline forwards the
chosen output cap unchanged rather than guessing a model maximum. The remaining
run deadline can stop a request sooner; retry timeout increments remain within
that same deadline.

## Output modes

`portable-json` adds a schema-format instruction but does not request a native
response format. The final JSON must parse and pass the complete local schema.
No Markdown-fence removal, missing-field insertion or silent repair occurs.

`json-object` requires every role-selected binding to use Chat and declare
`capabilities.jsonObject: true`. It requests native
`response_format: { "type": "json_object" }` for warmup and every review turn,
retaining schema instructions and local validation. It is not strict-schema
output and is unavailable for Responses in this profile. Declaring the capability
alone does not select the mode. See the [selection guide](../guides/models-and-budgets.md#select-native-json-object-output).

## Defaults

| Setting                                           | Default                           |
| ------------------------------------------------- | --------------------------------- |
| `version`, `profile`, `outputMode`                | `1`, `"local"`, `"portable-json"` |
| `run.timeout`                                     | `120000`                          |
| `run.maxModelCalls`, `run.maxToolCalls`           | `20`, `50`                        |
| `run.maxOutputTokens`                             | `20000`                           |
| `run.maxRequest`, `run.maxResponse`               | `16777216` each                   |
| `run.maxConversation`                             | `2097152`                         |
| `model.controls.maxOutputTokens`                  | `4096`                            |
| `model.controls.limits.timeout`                   | `30000`                           |
| `model.controls.limits.maxRequest`, `maxResponse` | `1048576` each                    |
| `review.findingScope`, `review.concurrency`       | `"defects"`, `1`                  |
| `review.maxAttempts`, `review.timeoutIncrement`   | `2`, `1000`                       |
| `mcp`                                             | `[]`                              |
| `warmup.components`, `warmup.indexing`            | `{}`, `{ "mode": "disabled" }`    |

For example, adding `"run": { "timeout": 600000 }` changes only the whole-run
deadline. Adding `"controls": { "limits": { "timeout": 60000 } }` inside the
model changes only its model-request deadline. Neither fragment is
a complete configuration. Other defaults and explicit selected controls remain.

## Run and review settings

All `run` counters are positive safe integers except `maxToolCalls`, which can be
zero. All configured timeouts/call/token/byte budgets accept values up to
`9007199254740991`; there is no separate Redline spending-policy ceiling.
They are not monetary or input-token caps. Capture, schema and source-validation
bounds remain separate.

`timeout` covers setup through finalization. Calls reserve before dispatch;
failed work remains charged. Each model call reserves its full selected output
cap and refunds only known unused tokens. Unknown usage keeps the reservation.
Request/response totals count serialized model/tool envelopes, including repeated
history, not exact network bytes or billing. `maxConversation` bounds
conversation size, not total process memory. No compaction or
history truncation grants more work.

| `review` field     | Contract                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| `findingScope`     | `"defects"` or `"defects-and-risks"`; selects the existing policy scope, not arbitrary focus instructions |
| `concurrency`      | Positive safe integer; concurrent files share run limits                                                  |
| `maxAttempts`      | Positive safe integer per-file allowance shared by initial work, retries and correction                   |
| `timeoutIncrement` | Nonnegative safe integer added for retry request deadlines, clamped to remaining run time                 |

At most one corrective continuation per file consumes that existing allowance.
No retry or correction resets run limits. The application reserves up to 10% of
the original timeout, capped at one second, for finalization without extending
the deadline. See [budget sizing](../guides/models-and-budgets.md#size-the-run-budget-for-the-target).

## MCP settings

Each `mcp[]` entry requires a unique `id`, boolean `required`, explicit `tools`
array of `{ name, readOnly }`, and a complete `transport`. Connection/tool names
use at most 128 ASCII letters, digits, underscores, periods or hyphens.
A required failure blocks completion; optional failure warns.

| Transport | Required fields                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `stdio`   | `kind`, absolute `executable`, string-array `args`, absolute `cwd`, nonsecret `environment` map, separate `credentials` map |
| `http`    | `kind`, trusted complete `url`, nonsecret `headers` map, separate `credentials` header map                                  |

In CLI JSON, credential map values are exact environment references. Stdio map
keys name child environment variables; HTTP map keys name headers. Stdio maps
must not overlap and inherit no host environment. Executable/cwd must resolve
outside the reviewed repository. HTTP forbids URL userinfo/fragments, redirects,
duplicate/reserved headers and authorization/token/secret/API-key headers in the
nonsecret map. Credential-bearing HTTP requires HTTPS except on loopback.
Explicit trusted private destinations are allowed. There is no browser OAuth
or legacy SSE fallback.

The review shares each connection across calls and launches owned stdio once.
No independent Redline MCP quota, lifetime, discovery, retry, concurrency,
transport-byte or operation-timeout cap is applied by the CLI. The enclosing run
allowance, cancellation, permissions, schema and capture-integrity rules still
apply. Noisy/slow servers can consume host resources until the review stops.
See [Connect MCP tools](../guides/mcp.md) before granting access.

## Warmup settings

The default `{ "components": {}, "indexing": { "mode": "disabled" } }` needs no
external tooling. Warmup remains a model conversation and uses the same run
allowance. `ready` allows file review to continue; it is not review completion.

`components` maps configured diagnostic labels to `null` or explicit operations.
Labels and selected indexing provider names use 1 to 128 ASCII letters, digits,
`_`, `.` or `-`. They identify observations, not installed products or adapters.
The legacy `cgc`, `gitnexus`, `sequential-thinking` and `context-mode` diagnostic
keys remain in reports. Omitted entries remain `not-configured` and warn.
If individual component warnings would exceed the report's 32-warning limit,
warmup summarizes their counts by status. Individual statuses remain in
`components`; security warnings and the optional indexing warning are retained.
Existing configurations and version-1 warmup reports need no migration.

Probe aliases keep the `probe_` prefix and replace `.` and `-` with `_` for
labels of at most 58 characters. Longer labels use `probe_` plus the first 58
hexadecimal characters of SHA-256 of the original label. Configuration rejects
alias collisions, including collisions with legacy labels. For example,
`a-b` and `a_b` cannot both be diagnostic labels.

Each operation has this structural form:

```json
{
  "call": {
    "kind": "mcp",
    "connectionId": "approved-connection",
    "name": "approved-tool",
    "arguments": {}
  },
  "resultSchema": {
    "type": "object",
    "properties": { "ok": { "type": "boolean" } },
    "required": ["ok"],
    "additionalProperties": false
  }
}
```

This is an illustrative operation, not a complete configuration or a bundled
health-check endpoint. Choose actual arguments and a supported result schema for
an already selected tool. Calls use preconfigured arguments, not model-selected
commands. Successful probes require matching `structuredContent`; catalog
presence alone is insufficient. Supported schemas are bounded structural JSON
Schema 2020-12 without remote refs, regexes, formats or combinators.

`indexing` is either `{ "mode": "disabled" }` or a record containing
`mode: "selected"`, a configured `provider` name, boolean `required`, and complete
`probe`, `indexOrReuse` and `query` operations of the same form. Index preparation
and query results must match the capture's repository/head/source-directory
identity, report `action: "index" | "reuse"` for preparation and `action: "query"`
for queries. These fields are named `repository`, `head` and `sourceDirectory`.
The repository identity is Redline's captured Git identity, not a forge URL.
A query needs a nonempty `matches` array of file-path strings. Redline reads
line 1 of the first match from captured source before accepting query readiness.
This witness does not attest every match or the entire index. Optional `persistence` is `shared`, `session-only` or `unknown`;
`databasePath` can remain unknown/null. These are tool observations, not proof
of cross-process reuse or permission to open a reported database.

Required indexing needs successful probe, preparation and source-backed query in
order. Required capability failure or invalid model diagnostics blocks. Optional
absence/failure warns rather than proving readiness. There is no automatic tool
installation, executable discovery, output translation or provider-specific
adapter. The configured name does not select different behavior. Native provider
readiness compatibility is not established by naming a provider or connecting
its MCP. See [optional indexing](../guides/mcp.md#optional-code-indexing) for
source-checked candidates and their limits.

## Validation failures

Preflight errors exit `2` with safe codes and fields, not private values.
Unknown structure, unsupported controls, unavailable credentials and
request/run-token conflicts remain failures. See
[Troubleshooting](../guides/troubleshooting.md#preflight-rejection) for the code
lookup and [Security](./security.md) for disclosure and redaction limits.
