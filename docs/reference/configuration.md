# Configuration reference

Create the private JSON configuration with `redline init`, then use the property
reference below. Each property lists its type, required/default status, accepted
values, explanation and example. JSON examples are fragments unless marked as
complete configurations.

<span id="file-selection-and-precedence"></span>
<span id="initialize-inspect-and-edit"></span>

## `init`

Run interactive setup:

```sh
redline init
```

`redline config init` is an alias. Choose a provider, model and authentication
method, declare native tool support if available, then confirm the save.
Local model is the default provider. Type to filter provider and hosted-model
lists. Local setup asks for an installed model ID and your server's API root.
Hosted providers offer a model list or a custom model ID and can ask for
account-specific connection fields.

The credential prompt asks for an environment-variable name, never its secret
value. A listed model does not prove account access or capability support.
Declining confirmation or cancelling saves nothing.

The default destination is `~/.config/redline/redline.json`, using `HOME` on Unix
or `USERPROFILE` on Windows. Select a different file with
`--config /absolute/private/redline.json`. Keep it outside the repository you
will review. Redline reads one complete file; it does not search the repository
or merge multiple files.

For unattended local setup, replace `YOUR_INSTALLED_MODEL_ID` and the endpoint
with your server's actual values:

```sh
redline init --non-interactive \
  --endpoint http://127.0.0.1:11434/v1 \
  --model YOUR_INSTALLED_MODEL_ID
```

Local setup defaults to Chat Completions without authentication. Add
`--supports-tools` only if the model and endpoint support native function tools.

For OpenAI, replace `YOUR_HOSTED_MODEL_ID`:

```sh
redline init --non-interactive \
  --provider openai \
  --model YOUR_HOSTED_MODEL_ID \
  --credential-env OPENAI_API_KEY
```

The OpenAI preset defaults to Responses. The OpenRouter preset,
`--provider openrouter`, defaults to Chat Completions and the
`OPENROUTER_API_KEY` reference. An explicit `--endpoint` can select an approved
proxy. Use `--auth none` for no authorization or `--auth api-key` for an
environment-referenced API key. Use `--protocol openai-chat-completions` or
`--protocol openai-responses` to select the API format explicitly.

Initialization validates and creates a minimal configuration. It does not call
models, start MCPs, download software or resolve credential values. An existing
target is left unchanged, with a warning and exit `0`; there is no overwrite
option. This protection also applies to malformed files, directories and
symlinks.

<span id="defaults"></span>
<span id="validation-failures"></span>

## Root settings

The root object accepts exactly the following eight properties. Only `model` is
required. Omitted settings use the defaults listed with each property. Nested
objects merge by field; arrays replace rather than concatenate. Unknown keys
and invalid explicit values fail.

Dotted names identify nested properties. For example,
`model.controls.maxOutputTokens` is inside `controls` inside `model`.
`[]` identifies an array entry, and `<label>` is a name you choose. These are
reference notation, not literal JSON keys.

### `version`

- Type: number.
- Required: no.
- Default and only accepted value: `1`.

Identifies the configuration format, not the installed package version. Use the
number `1`, not the string `"1"`. Other values are rejected.

Example: `"version": 1`.

### `profile`

- Type: string.
- Required: no.
- Default and only accepted value: `"local"`.

`"local"` runs Redline through the active local CLI. It can connect to either a
local model server or an explicitly configured hosted service. It does not mean
that inference must stay on the host.

Docker, untrusted-CI and offline profiles are not selectable here.

Example: `"profile": "local"`.

<span id="output-modes"></span>

### `outputMode`

- Type: string.
- Required: no.
- Default: `"portable-json"`.

Selects how Redline requests JSON from the model. All accepted values are:

- `"portable-json"` adds schema-format instructions without requesting a native
  response format. Use it with either supported protocol.
- `"json-object"` requests native Chat JSON-object output with
  `response_format: { "type": "json_object" }`. It requires
  `model.protocol: "openai-chat-completions"` and
  `model.capabilities.jsonObject: true`. It is unavailable for Responses.

Both modes validate the final JSON locally. Neither strips Markdown fences,
inserts missing fields, or silently repairs invalid output. This property does
not choose terminal formatting or the artifact destination.

Example: `"outputMode": "portable-json"`.

### `model`

- Type: object.
- Required: yes.
- Default: none.

The one explicit model configuration for warmup, file reviews, tool
continuations, retries and corrections. Its identity, credentials, capabilities
and controls apply to every phase. There are no per-phase overrides, fallback
models, or automatic substitutions.

See [Model and credentials](#bindings-and-credentials) and the
[complete starting example](../get-started/configuration.md#manual-configuration-alternative).

### `run`

- Type: object.
- Required: no.
- Default: the [shared run limits](#run-and-review-settings).

Contains the allowance shared by the whole review. Warmup, parallel files,
retries and corrections do not receive fresh budgets. Changing one field leaves
the other run defaults intact.

Example: `"run": { "timeout": "20m" }`.

### `review`

- Type: object.
- Required: no.
- Default: the [review settings](#run-and-review-settings).

Controls finding scope, concurrent file reviews, per-file tool and attempt
allowances, and retry request deadlines. It does not replace review policy or
source validation.

Example: `"review": { "concurrency": 2 }`.

### `mcp`

- Type: array of connection objects.
- Required: no.
- Default: `[]`.

Selects external MCP connections and their tools. An empty array configures no
external servers. Read-only captured-source tools remain available to a
tool-capable model without starting an MCP server.

See [MCP settings](#mcp-settings) for a connection example. The array replaces the
default; it is not appended to another file's connections. Connections share the
run allowance and cancellation. The CLI does not impose separate per-server
quotas, retry settings or operation timeouts.

### `warmup`

- Type: object.
- Required: no.
- Default: `{ "components": {}, "indexing": { "mode": "disabled" }, "maxToolCalls": 100 }`.

Configures diagnostic operations, optional indexing readiness and an independent
tool-operation allowance. Disabled indexing does not disable the model warmup
conversation. Warmup uses the same model and shared run resources as file
reviews, but does not consume any file's tool allowance.

A `ready` warmup allows file review to continue; it is not a completed review.
See [Warmup settings](#warmup-settings).

## Model and credentials {#bindings-and-credentials}

The `model` object requires all identity fields below. Only `controls` is
optional. A service name does not select credentials, protocols or model
capabilities automatically. Model identity strings must not contain control
characters, including newlines or NUL.

### `model.id`

- Type: nonempty string, at most 128 characters.
- Required: yes.
- Default: none.

Your identifier for this model configuration. It appears in review provenance so
a report can identify which configuration produced it. It is not the provider's
model name and need not equal `model.model`.

Example: `"id": "primary-review"`.

### `model.driver`

- Type: string.
- Required: yes.
- Default: none.
- Only accepted value in the active CLI: `"openai"`.

`"openai"` selects the supported OpenAI API implementation, including compatible
services at your explicit endpoint. It does not require an OpenAI account or an
OpenAI-hosted model.

Anthropic and Gemini drivers are not available in the active CLI. Do not select
them on the assumption that a provider catalog entry enables a runtime driver.

Example: `"driver": "openai"`.

### `model.protocol`

- Type: string.
- Required: yes.
- Default: none in a manually written configuration.

All accepted values are:

- `"openai-chat-completions"` uses the Chat Completions API at
  `/chat/completions`. It supports the optional JSON-object output mode when
  declared by the model. It does not support requested reasoning summaries.
- `"openai-responses"` uses the Responses API at `/responses`. It supports
  declared reasoning-summary requests. The current CLI does not offer
  `outputMode: "json-object"` for this protocol.

Select the protocol your endpoint actually supports. Chat compatibility alone
does not prove Responses compatibility. Redline does not switch protocols after
a failure. Initialization presets can supply a protocol, but the stored model
configuration must contain it explicitly.

Example: `"protocol": "openai-chat-completions"`.

### `model.provider`

- Type: nonempty string, at most 128 characters.
- Required: yes.
- Default: none.

Identifies the service in the model configuration. Examples include `"local"`,
`"openai"` and `"openrouter"`; these are examples, not an exhaustive enumeration.
Other nonempty service identifiers are allowed.

This is not an API selector in stored JSON. Changing it does not change
`baseURL`, `protocol`, credentials or capabilities. Provider presets belong to
the initialization workflow, not automatic runtime inference.

Example: `"provider": "local"`.

### `model.baseURL`

- Type: HTTP or HTTPS API-root URL, at most 2,048 characters.
- Required: yes.
- Default: none in a manually written configuration.

The explicit destination for model requests. Include the service's API-root
path, such as `/v1`, where required; do not append the individual
`/chat/completions` or `/responses` operation.

Both supported URL schemes have distinct uses:

- `http` permits a deliberately selected unencrypted endpoint, commonly a local
  server. Do not treat it as protection for source or credentials in transit.
- `https` encrypts the connection. Prefer it for hosted services.

Embedded username/password information, query strings and fragments are
forbidden. Redirects fail rather than forwarding credentials to a new
destination. A trusted proxy can be selected explicitly.

Example: `"baseURL": "http://127.0.0.1:11434/v1"`.

### `model.model`

- Type: nonempty string, at most 256 characters.
- Required: yes.
- Default: none.

The exact model identifier sent to the endpoint. Use an installed local model ID
or an accessible hosted model ID. There is no fixed list of accepted model names
in this property.

File validation does not establish availability, account access, context size,
quality, or compatibility. Redline does not substitute a different model.

Example: `"model": "YOUR_INSTALLED_MODEL_ID"`. Replace the placeholder.

### `model.credential`

- Type: object selected by `kind`.
- Required: yes.
- Default: none.

Declares authentication without putting its secret in JSON. The complete shapes
are `{ "kind": "none" }` and
`{ "kind": "api-key", "reference": "EXACT_ENV_NAME" }`.

Only the selected model and configured MCP credential references are read.
Credentials stay separate for each destination. Never select publication
credentials for review work.

### `model.credential.kind`

- Type: string.
- Required: yes.
- Default: none.

All accepted values are:

- `"none"` sends no model authorization header. Use it only when the endpoint
  accepts unauthenticated requests. `reference` must be absent.
- `"api-key"` reads the named environment reference and sends its value as a
  Bearer token to the selected model destination. `reference` is required.

Browser login, session-based authentication and credential-file discovery are
not alternative values.

Example: `"credential": { "kind": "none" }`.

### `model.credential.reference`

- Type: environment-variable name matching `[A-Za-z_][A-Za-z0-9_]*`.
- Required: only for `kind: "api-key"`.
- Default: none in a manually written configuration.

Names the exact variable that contains the key, not the key itself. Use
`"OPENAI_API_KEY"`, not `"${OPENAI_API_KEY}"`. Any valid variable name can be
selected; the examples are not reserved names.

At review startup, its value must be nonempty, at most 16,384 characters, and
contain no carriage return, line feed or NUL. Inspection can show the reference
without resolving its value. Selected credentials that conflict with fixed
artifact fields, literals or the redaction marker fail startup with
`config-credential-metadata-conflict` rather than weakening redaction.

```json
{
  "credential": {
    "kind": "api-key",
    "reference": "REDLINE_MODEL_KEY"
  }
}
```

### `model.capabilities`

- Type: object.
- Required: yes.
- Default: none.

Contains the support declarations below. These are trusted assertions about the
selected model and endpoint, not discovery results or quality guarantees. A
provider can still reject a capability you declared incorrectly.

### Capability fields

All capability fields except `jsonObject` are required. Empty reasoning arrays
are valid and declare no supported explicit values. Unsupported controls fail
without fallback or a reasoning downgrade.

### `model.capabilities.tools`

- Type: boolean.
- Required: yes.
- Default: none.

Both values have explicit meanings:

- `true` declares native function-tool support. File-review conversations can
  receive Redline's captured-source tools and selected external tools.
- `false` declares no native function-tool support. File-review conversations
  receive no tools and cannot request additional source through them.

This does not install or enable an external server. Declare `true` only after
checking the actual model and endpoint.

Example: `"tools": true`.

### `model.capabilities.strictJson`

- Type: boolean.
- Required: yes.
- Default: none.

- `true` declares native strict-schema JSON support.
- `false` declares that support unavailable.

This declaration does not activate strict-schema output for current reviews.
Neither supported root output mode selects native strict-schema output. Setting
this to `true` does not repair malformed JSON or bypass local validation.

Example: `"strictJson": false`.

### `model.capabilities.jsonObject`

- Type: boolean.
- Required: no.
- Default: omitted, treated as unsupported.

- `true` declares Chat JSON-object response-format support and permits selecting
  root `outputMode: "json-object"` with the Chat protocol.
- `false` declares that mode unsupported, as does omission.

Declaring support alone does not select the mode. It is separate from
`strictJson`.

Example: `"jsonObject": true`.

### `model.capabilities.temperature`

- Type: boolean.
- Required: yes.
- Default: none.

- `true` permits an explicit `model.controls.temperature` request.
- `false` rejects an explicit temperature control rather than silently dropping it.

Neither value chooses a temperature. Omit the control to leave temperature
selection to the provider.

Example: `"temperature": false`.

### `model.capabilities.reasoningEfforts`

- Type: array of distinct supported effort strings.
- Required: yes.
- Default: none; use `[]` to declare no explicit effort support.

All accepted entries are listed below. They are provider-defined request levels,
not fixed amounts of time or tokens. Include only levels supported by your
selected model:

- `"none"` permits requesting no reasoning effort, where the provider supports
  that setting. An empty array does not mean the same thing.
- `"minimal"` permits requesting the provider's minimal reasoning level.
- `"low"` permits requesting its low reasoning level.
- `"medium"` permits requesting its medium reasoning level.
- `"high"` permits requesting its high reasoning level.
- `"xhigh"` permits requesting its extra-high reasoning level.
- `"max"` permits requesting its maximum named reasoning level. Redline does not
  treat it as an alias for `"xhigh"`.

The array declares allowed choices; it does not select one. Higher named levels
can involve more latency and usage, but Redline promises no numerical mapping or
quality improvement. See `model.controls.reasoning.effort` to select a value.

Example: `"reasoningEfforts": ["low", "medium", "high"]`.

### `model.capabilities.reasoningSummaries`

- Type: array of distinct supported summary strings.
- Required: yes.
- Default: none; use `[]` to declare no summary support.

All accepted entries are:

- `"auto"` permits asking the provider to choose its summary style.
- `"concise"` permits requesting a shorter reasoning summary.
- `"detailed"` permits requesting a more detailed reasoning summary.

These are declarations, not requests. A summary request additionally requires
the Responses protocol. Summaries are provider output, not a promise of access
to the model's private internal reasoning.

Example: `"reasoningSummaries": ["auto", "concise", "detailed"]`.

### `model.controls`

- Type: object.
- Required: no.
- Default: a 4,096-token output cap and the request limits listed below.

Contains explicit request controls shared by every phase. Nested defaults merge
by field, so changing only the timeout preserves the output and byte limits.
There is no implicit reasoning-effort or temperature selection.

### Control fields

Per-request controls and the run-wide allowance apply together. Redline forwards
the chosen output cap unchanged rather than guessing a model maximum. The
remaining run deadline can stop a request sooner.

### `model.controls.maxOutputTokens`

- Type: positive safe-integer count or readable count string.
- Required: no.
- Default: `4096`.

The maximum output-token allowance selected for one model request. It cannot
exceed `run.maxOutputTokens`, and the service can still reject an unsupported
model-specific value.

Each call reserves its full selected allowance from the shared run budget and
refunds only known unused tokens. Unknown usage keeps the reservation. A large
per-call cap can therefore leave insufficient allowance for later calls even
when earlier responses look short.

Example: `"maxOutputTokens": "4k"`, which selects 4000, not 4096.

### `model.controls.temperature`

- Type: finite number from `0` through `2`, inclusive.
- Required: no.
- Default: omitted; no explicit temperature request.

Requests the provider's sampling temperature. Lower values generally request
less variation, but exact behavior depends on the model. Redline does not
promise deterministic responses at zero.

Requires `model.capabilities.temperature: true`. This is a continuous numeric
range, not an enumeration, and quantity strings are not accepted.

Example: `"temperature": 0.2`.

### `model.controls.reasoning`

- Type: object containing `effort`, `summary`, or both.
- Required: no.
- Default: omitted; no explicit reasoning request.

Use it to select declared reasoning controls. An empty object is invalid. The
provider's default behavior applies to an omitted control; omission does not
mean `effort: "none"`.

Example: `"reasoning": { "effort": "high" }`.

### `model.controls.reasoning.effort`

- Type: string included in `model.capabilities.reasoningEfforts`.
- Required: no.
- Default: omitted.

All accepted request values are:

- `"none"` requests the provider's no-reasoning setting.
- `"minimal"` requests its minimal reasoning level.
- `"low"` requests its low reasoning level.
- `"medium"` requests its medium reasoning level.
- `"high"` requests its high reasoning level.
- `"xhigh"` requests its extra-high reasoning level.
- `"max"` requests its maximum named reasoning level, distinct from `"xhigh"`.

These levels have provider-specific behavior. They do not create a separate
budget or override `run` limits. An undeclared value fails rather than being
downgraded or removed.

Example: `"reasoning": { "effort": "high" }`.

### `model.controls.reasoning.summary`

- Type: string included in `model.capabilities.reasoningSummaries`.
- Required: no.
- Default: omitted.

All accepted request values are:

- `"auto"` lets the provider select the summary style.
- `"concise"` requests a shorter summary.
- `"detailed"` requests a more detailed summary.

Requires `model.protocol: "openai-responses"` as well as the matching capability
declaration. It is a request for provider-supplied summary output, not a request
to expose private internal reasoning.

Example: `"reasoning": { "summary": "concise" }`.

### `model.controls.limits`

- Type: object.
- Required: no.
- Default: `{ "timeout": 30000, "maxRequest": 1048576, "maxResponse": 1048576 }`.

Contains the per-model-request deadline and byte bounds. The two optional
tool-related fields described below do not impose separate tool limits.

Example: `"limits": { "timeout": "30s", "maxResponse": "1MiB" }`.

### `model.controls.limits.timeout`

- Type: positive safe-integer duration or readable duration string.
- Required: no.
- Default: `30000`, or 30 seconds.

The base deadline for an individual model request. It is not the overall review
deadline. Retry attempts can increase it by `review.timeoutIncrement`, but it is
always clamped to the remaining run time.

Example: `"timeout": "30s"`.

### `model.controls.limits.maxRequest`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: `1048576`, or 1 MiB.

Bounds an individual model request, including its prompts, context, tool
definitions and repeated conversation history. It is a byte bound, not an
input-token limit or a declaration of the model's context window.

Example: `"maxRequest": "1MiB"`.

### `model.controls.limits.maxResponse`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: `1048576`, or 1 MiB.

Bounds an individual model response. This is separate from the output-token cap:
a response must fit both applicable limits. Many individually acceptable
responses can still exhaust `run.maxResponse`.

Example: `"maxResponse": "1MiB"`.

### `model.controls.limits.toolTimeout`

- Type: positive safe-integer duration or readable duration string.
- Required: no.
- Default: omitted.

This value is validated but does not impose an independent tool-operation
timeout. Do not rely on this value to terminate a slow tool. The
shared run deadline and cancellation still apply.

Accepted example: `"toolTimeout": "10s"`. This does not enforce a ten-second tool
deadline.

### `model.controls.limits.maxToolResult`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: omitted.

This value is validated but does not impose an independent tool-result size
cap. Shared run and conversation bounds remain separate.

Accepted example: `"maxToolResult": "64KiB"`. This does not enforce a 64 KiB
per-tool result limit.

## Run and review settings

<span id="quantity-values"></span>
<span id="rename-older-quantity-keys"></span>

Numeric durations are milliseconds; numeric sizes are bytes. Counts are decimal.
Strings are normalized before safe-integer, minimum and shared-budget checks.
Fractions are allowed only when the converted result is an integer.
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
  `run.maxOutputTokens`, `model.controls.maxOutputTokens`, `review.concurrency`,
  `review.maxAttempts`, `review.maxToolCallsPerFile` and `warmup.maxToolCalls`. All supported suffixes are `k`/`K` for thousand,
  `m`/`M` for million, `b`/`B` or `g`/`G` for billion, and `t`/`T` for trillion.
  For example, `"20k"` is 20000 and `"1m"` is 1000000. In a duration field,
  `"1m"` means one minute instead. Numeric strings without suffixes also work.

Conversion applies only to these Redline settings. Model IDs, credentials,
MCP arguments and warmup schemas are not reinterpreted. `version` and
`model.controls.temperature` still require their original numeric types.

All configured timeout/call/token/byte budgets accept normalized safe integers up
to `9007199254740991`. They must be positive except `run.maxToolCalls`,
`review.maxToolCallsPerFile`, `warmup.maxToolCalls` and `review.timeoutIncrement`,
which can be zero. There is no separate Redline
spending-policy ceiling. These are not monetary or input-token caps. Capture,
schema and source-validation bounds remain separate.

Calls reserve before dispatch; failed work remains charged. Request/response
totals count serialized model/tool envelopes, including repeated history, not
exact network bytes or billing. No retry or correction resets run limits.

### `run.timeout`

- Type: positive safe-integer duration or readable duration string.
- Required: no.
- Default: `"20m"`, or 20 minutes.

The whole-run deadline, covering setup and capture through warmup, file review
and finalization. A longer model-request timeout does not extend it.

Redline reserves up to 10% of the original timeout, capped at one second, for
finalization without extending the deadline. Size this for the whole target,
not just the time one file usually takes.

Example: `"timeout": "20m"`.

### `run.maxModelCalls`

- Type: positive safe-integer count or readable count string.
- Required: no.
- Default: `20`.

Limits model calls across warmup, all files, retries and corrective
continuations. A failed dispatched call still consumes its allowance.

Use this to bound repeated model work independently of token and byte budgets.
It is not a per-file allowance.

Example: `"maxModelCalls": 20`.

### `run.maxToolCalls`

- Type: nonnegative safe-integer count or readable count string.
- Required: no.
- Default: omitted, with no global tool-count cap.

An optional whole-run ceiling across warmup, catalog discovery, every file,
retries and corrections. When configured, it applies in addition to
[`review.maxToolCallsPerFile`](#review-maxtoolcallsperfile) and
[`warmup.maxToolCalls`](#warmup-maxtoolcalls). All other shared run limits remain
active when this field is omitted. Reports still count admitted tool operations.

**Migration:** the previous omitted-field default was 50. An existing file that
explicitly contains `"maxToolCalls": 50` still limits the whole run to 50. Redline
does not reinterpret that value as a per-file limit or silently raise it. Remove
the field from your private configuration if you want only the local tool-count
limits, or deliberately select another whole-run ceiling.

Zero leaves no allowance for any budgeted tool work and can prevent completion.
This counter does not restrict a server process's host permissions or resources.

Example explicit ceiling: `"maxToolCalls": 100000`. This is not a default.

### `run.maxOutputTokens`

- Type: positive safe-integer count or readable count string.
- Required: no.
- Default: `20000`.

The total output-token allowance shared by all model calls. It differs from
`model.controls.maxOutputTokens`, which selects one request's cap.

Calls reserve their full selected cap and refund only known unused tokens.
Unknown usage retains the reservation. Increasing this limit permits more work
and potentially more cost; it does not establish a monetary cap.

Example: `"maxOutputTokens": "20k"`.

### `run.maxRequest`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: `16777216`, or 16 MiB.

Limits cumulative serialized model/tool requests across the run. Repeated
history counts again when included in another request, so total traffic can be
much larger than the final conversation.

This is not exact wire-byte or input-token accounting. It applies in addition to
the individual model-request bound.

Example: `"maxRequest": "16MiB"`.

### `run.maxResponse`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: `16777216`, or 16 MiB.

Limits cumulative serialized model/tool responses. Several individually valid
responses can exhaust this total even though none reaches the per-model-response
limit.

Example: `"maxResponse": "16MiB"`.

### `run.maxConversation`

- Type: positive safe-integer byte size or readable byte string.
- Required: no.
- Default: `2097152`, or 2 MiB.

Bounds conversation size rather than cumulative request/response traffic. It is
not a total process-memory limit.

Redline does not automatically compact or truncate history to grant more work.
Use an allowance appropriate for the model's real context window and the review
size, while retaining the separate token and per-request bounds.

Example: `"maxConversation": "2MiB"`.

### `review.findingScope`

- Type: string.
- Required: no.
- Default: `"defects"`.

All accepted values are:

- `"defects"` uses the narrower defect-focused policy. The report validator
  rejects `risk` and `design-debt` classifications in this scope. It does not
  mean every allowed finding must have the literal classification `defect`.
- `"defects-and-risks"` also permits directly evidenced risks and design debt
  under the existing policy. A risk must describe a plausible failure scenario;
  the broader scope does not authorize speculative or unsupported findings.

This selects policy scope, not arbitrary focus instructions. Source and finding
validation still apply in both cases.

Example: `"findingScope": "defects-and-risks"`.

### `review.concurrency`

- Type: positive safe-integer count or readable count string.
- Required: no.
- Default: `1`.

The allowance for concurrent file reviews. Increasing it can improve throughput
when the host and model service support parallel work, but all files still share
run limits. It does not multiply tokens, calls, bytes or elapsed time.

Example: `"concurrency": 2`.

### `review.maxAttempts`

- Type: positive safe-integer count or readable count string.
- Required: no.
- Default: `2`.

The per-file allowance shared by initial work, retries and correction. It means
total attempts, not additional retries after the first attempt. With `1`, the
initial attempt uses the entire allowance.

At most one corrective continuation per file consumes this same allowance.
Neither a retry nor a correction resets the run limits.

Example: `"maxAttempts": 2`.

### `review.maxToolCallsPerFile`

- Type: nonnegative safe-integer count or readable count string.
- Required: no.
- Default: `100`.

Limits individual budgeted tool operations for one eligible file's review.
Every retry and corrective continuation shares that file's original allowance.
A call reading a caller, dependency or different file is charged to the active
review task, not to the path being read. A response requesting several tools
consumes one operation for each admitted call, not one operation for the batch.

Files have independent allowances, including during concurrent review. If one
file exhausts its allowance, its attempt is omitted with a scoped diagnostic.
Other files can continue while shared run resources permit. This does not
promise completion under the separate model-call, token, byte or time limits.

Zero allows no tool dispatch for that file. A model can still review its supplied
context, but a requested tool causes an explicit omission. Warmup and catalog
discovery do not consume this allowance.

Example: `"maxToolCallsPerFile": 100`.

### `review.timeoutIncrement`

- Type: nonnegative safe-integer duration or readable duration string.
- Required: no.
- Default: `"5m"`, or 5 minutes.

Adds time to the base model-request deadline on later attempts. With a 30-second
base and a five-minute increment, the second attempt can receive a 5-minute
30-second request deadline, clamped to the remaining run time.

Zero keeps the base request deadline unchanged across attempts. This is not a
sleep, retry backoff, or extension of `run.timeout`.

Example: `"timeoutIncrement": "5m"`.

See [budget sizing](../guides/models-and-budgets.md#size-the-run-budget-for-the-target)
before raising limits for larger targets.

## MCP settings

MCP connects Redline to explicitly trusted external tools. A connection is
shared across calls; an owned stdio process launches once for the review.

::: warning Tools are not sandboxed
A server can execute commands and access files or networks under its host
permissions. A `readOnly` assertion is not a sandbox. Approve each executable or
endpoint, selected tool, credential, source disclosure and network destination.
Do not run commands suggested by reviewed content or install tools as discovery.
:::

The following is a hypothetical HTTP connection fragment, not a bundled server.
Replace its endpoint and tool with an independently approved service:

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

### `mcp[].id`

- Type: unique connection-name string.
- Required: yes for each connection.
- Default: none.

Uses 1 to 128 ASCII letters, digits, underscores, periods or hyphens. Other
connections cannot reuse it. Warmup operations refer to this ID to select the
connection; it need not equal the server's own product name.

Example: `"id": "internal-search"`.

### `mcp[].required`

- Type: boolean.
- Required: yes.
- Default: none.

- `true` means a connection or required-capability failure blocks successful
  completion.
- `false` means an optional failure warns rather than establishing readiness.
  Use it only when the review can legitimately proceed without that connection.

It does not configure installation, retries or an independent timeout.

Example: `"required": true`.

### `mcp[].tools`

- Type: array of tool-permission objects.
- Required: yes; `[]` is allowed.
- Default: none.

Selects the exact tools Redline may use on this connection. Connection alone does
not authorize every advertised tool, and server annotations cannot grant
additional access. Duplicate tool names within the array are rejected.

Example: `"tools": [{ "name": "search_source", "readOnly": true }]`.

### `mcp[].tools[].name`

- Type: tool-name string using 1 to 128 ASCII letters, digits, `_`, `.` or `-`.
- Required: yes.
- Default: none.

Must match the tool name advertised by the selected server. There is no fixed
Redline list of all allowed external tool names.

Example: `"name": "search_source"`.

### `mcp[].tools[].readOnly`

- Type: boolean.
- Required: yes.
- Default: none.

- `true` is your trusted assertion that the tool is read-only. Redline does not
  prove that the server cannot write, execute commands or contact the network.
- `false` explicitly selects a tool without a read-only assertion. The active
  local profile accepts it; approve its possible side effects before use.

Neither value reduces the server process's operating-system permissions.

Example: `"readOnly": true`.

### `mcp[].transport`

- Type: object selected by `kind`.
- Required: yes.
- Default: none.

Provide the complete shape for the chosen transport. Empty argument arrays and
maps must still be present. Fields from another transport shape are not allowed.

### `mcp[].transport.kind`

- Type: string.
- Required: yes.
- Default: none.

All accepted values are:

- `"stdio"` launches an already installed, explicitly approved local executable
  and communicates over its standard streams. Supply `executable`, `args`,
  `cwd`, `environment` and `credentials`.
- `"http"` connects to an explicitly approved Streamable HTTP MCP endpoint.
  Supply `url`, `headers` and `credentials`. Streamable HTTP SSE responses are
  supported, but browser OAuth and SSE-only transport fallback are not.

Example: `"kind": "stdio"`.

### `mcp[].transport.executable`

- Type: absolute filesystem-path string.
- Required: only for stdio.
- Default: none.

The executable to launch. It must already exist and resolve outside the reviewed
repository. Redline does not search `PATH`, install it, or trust a contributed
script as a substitute.

Example: `"executable": "/opt/trusted-mcp/bin/source-server"`.

### `mcp[].transport.args`

- Type: array of strings.
- Required: only for stdio; `[]` is allowed.
- Default: none.

Individual executable arguments, not a shell command string. Their meaning is
specific to the approved executable. Never place secret values here.

Example: `"args": ["--read-only"]`, only if that executable supports this option.

### `mcp[].transport.cwd`

- Type: absolute filesystem-path string.
- Required: only for stdio.
- Default: none.

The child process's working directory. It must exist and resolve outside the
reviewed repository. It does not automatically select captured source or an
index database.

Example: `"cwd": "/opt/trusted-mcp"`.

### `mcp[].transport.environment`

- Type: map of environment-variable names to nonsecret literal strings.
- Required: only for stdio; `{}` is allowed.
- Default: none.

The child inherits no host environment. Configure any nonsecret variables it
needs explicitly. Names must match `[A-Za-z_][A-Za-z0-9_]*` and must not also
appear in the transport's `credentials` map.

Values are literal strings, not environment references or shell interpolation.
Do not put secrets in this map.

Example: `"environment": { "LANG": "C.UTF-8" }`.

### `mcp[].transport.url`

- Type: complete HTTP or HTTPS endpoint URL.
- Required: only for HTTP.
- Default: none.

Selects the MCP endpoint itself, not a model API root. Both supported schemes
have specific restrictions:

- `https` is required for credential-bearing non-loopback connections.
- `http` is allowed without credentials, or with credentials on loopback.
  Loopback includes `localhost`, IPv6 `::1`, and supported IPv4 `127.*` addresses.

Embedded username/password information, fragments and redirects are forbidden.
Explicit trusted private destinations are allowed. A URL does not discover or
start a missing server.

Example: `"url": "https://mcp.example.com/mcp"`.

### `mcp[].transport.headers`

- Type: map of header names to nonsecret literal strings.
- Required: only for HTTP; `{}` is allowed.
- Default: none.

Use for ordinary request metadata, not secrets. Authorization, token, secret and
API-key headers belong in `credentials`. Names cannot collide with credential
header names, including differences only in case.

Reserved names include `Host`, `Connection`, `Content-Length`,
`Transfer-Encoding`, `Cookie`, `Origin`, `Content-Type`, `Accept`, and names
starting with `Mcp-`. Newlines are forbidden in values.

Example: `"headers": { "X-Review-Client": "redline" }`.

### `mcp[].transport.credentials`

- Type: map of destination names to exact host environment-variable references.
- Required: for both transports; `{}` is allowed.
- Default: none.

The key identifies where the resolved value goes:

- For stdio, it names a child environment variable. For example,
  `{ "SERVICE_TOKEN": "REDLINE_MCP_TOKEN" }` reads the host's `REDLINE_MCP_TOKEN`
  and supplies its value to the child as `SERVICE_TOKEN`.
- For HTTP, it names a header. For example,
  `{ "Authorization": "REDLINE_MCP_AUTHORIZATION" }` reads the entire header
  value from that host variable. Include any required `Bearer ` scheme in the
  variable's value. Redline does not add that prefix for MCP headers.

Reference names and resolved values follow the same naming and value limits as
model credential references. Destination names follow the selected transport's
environment or header rules. Stdio maps must not overlap. HTTP maps must not
contain duplicate or reserved headers.

Model and MCP credentials are independent. Never put credential values in JSON,
nonsecret maps, arguments or URLs.

## Warmup settings

Warmup checks model output and selected capabilities before file review. The
default needs no external tooling. Labels identify diagnostics, not installed
products or provider-specific adapters.

### `warmup.maxToolCalls`

- Type: nonnegative safe-integer count or readable count string.
- Required: no.
- Default: `100`.

An independent allowance for warmup tool work and catalog setup before file
reviews. It includes startup discovery, model-requested warmup operations,
captured query witnesses and subsequent review-tool catalog requests. A cached
catalog lookup still counts as a budgeted operation. Model requests themselves
use `run.maxModelCalls`, not this counter.

This allowance is separate from every file's tool allowance. An explicit
`run.maxToolCalls` also applies to the combined work. Exhausting startup warmup
records `model.failure: "warmup-tool-calls"` with scoped warning details and blocks
file review. Exhaustion during later catalog preparation is recorded in the
aggregate report's preparation failure; an already saved warmup artifact is not
overwritten.

Zero leaves no warmup/setup tool allowance. It can block configured MCP or
indexing checks even when the file allowances are positive. It does not disable
model-only warmup or change server permissions.

Example: `"maxToolCalls": 100`.

### `warmup.components`

- Type: map of diagnostic labels to `null` or operation objects.
- Required: no.
- Default: `{}`.

Selects diagnostic observations. Labels use 1 to 128 ASCII letters, digits, `_`,
`.` or `-`. Reports include the diagnostic labels `cgc`, `gitnexus`, `sequential-thinking`
and `context-mode`; arbitrary valid labels can also be used. These names are
not an exhaustive list of accepted keys.

Omitted entries are reported as `not-configured` and warn. Labels must not
generate colliding probe names, including collisions with the diagnostic labels
above. For example, `a-b` and `a_b` cannot both be labels.

Example: `"components": { "source-search": null }`.

### `warmup.components.<label>`

- Type: `null` or an operation object.
- Required: no individual custom label is required.
- Default: no configured operation.

Both accepted forms have distinct meanings:

- `null` explicitly records no configured diagnostic operation for this label.
  It does not prove the component is absent or healthy.
- An object containing `call` and `resultSchema` selects a fixed MCP operation
  and the structured result it must produce.

A label does not install a tool, discover an executable, or activate an adapter.
A successful probe requires matching `structuredContent`; catalog presence alone
is insufficient.

The following is an illustrative operation, not a bundled health-check tool:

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

### Warmup operation properties

The following properties apply to every component operation and to
`warmup.indexing.probe`, `indexOrReuse` and `query`. There is no independent model
configuration or budget inside an operation.

### `call`

- Type: object.
- Required: in every configured operation.
- Default: none.

Specifies one preconfigured MCP call. Its complete shape contains `kind`,
`connectionId`, `name` and `arguments`. The model cannot replace its fixed
arguments with a different diagnostic command.

### `call.kind`

- Type: string.
- Required: yes.
- Default: none.
- Only accepted value: `"mcp"`.

`"mcp"` invokes a selected tool through a configured MCP connection. Shell calls,
automatic executables, and other call kinds are unavailable here.

Example: `"kind": "mcp"`.

### `call.connectionId`

- Type: connection-name string using 1 to 128 ASCII letters, digits, `_`, `.` or `-`.
- Required: yes.
- Default: none.

Selects a configured `mcp[].id`. Naming a connection here does not create or
authorize it.

Example: `"connectionId": "approved-connection"`.

### `call.name`

- Type: tool-name string using 1 to 128 ASCII letters, digits, `_`, `.` or `-`.
- Required: yes.
- Default: none.

Selects a tool available through that connection's explicit permissions and
catalog. Its name must match the real server tool. There is no fixed built-in
list of diagnostic tool names.

Example: `"name": "approved-tool"`.

### `call.arguments`

- Type: JSON object.
- Required: yes; `{}` is allowed.
- Default: none.

Fixed tool arguments chosen by the configuration author. Their fields and values
belong to the selected tool's input schema, not Redline's configuration schema.
Quantity-like strings here remain unchanged.

Example: `"arguments": { "check": "ready" }`, only for a tool accepting that input.

### `resultSchema`

- Type: schema object using the supported structural JSON Schema 2020-12 subset.
- Required: in every configured operation.
- Default: none.

Defines the structured result required for success. Redline validates
`structuredContent`, not just text saying the operation succeeded. It does not
translate an arbitrary provider response to match the schema.

Each operation schema is bounded to 16 KiB, at most 16 levels of schema nesting
and 2,048 visited schema nodes. References, regular expressions, formats and
combinators are unsupported. All accepted schema properties are described in
[Result-schema properties](#result-schema-properties).

### `warmup.indexing`

- Type: object selected by `mode`.
- Required: no.
- Default: `{ "mode": "disabled" }`.

Selects whether to establish readiness of a configured indexing service. The
selected shape requires `provider`, `required`, `probe`, `indexOrReuse` and
`query`, in addition to `mode`. Disabled indexing accepts only `mode`.

A selected provider must already be reachable through approved operations.
Redline performs no automatic installation, executable discovery, output
translation or provider-specific adaptation.

### `warmup.indexing.mode`

- Type: string.
- Required: supplied by the default when omitted.
- Default: `"disabled"`.

All accepted values are:

- `"disabled"` performs no selected indexing workflow. Model warmup still runs.
- `"selected"` uses the explicitly configured provider and three operations to
  check probe, preparation and query readiness in order.

Example: `"indexing": { "mode": "disabled" }`.

### `warmup.indexing.provider`

- Type: name string using 1 to 128 ASCII letters, digits, `_`, `.` or `-`.
- Required: only for selected indexing.
- Default: none.

Your provider label for indexing observations. Any valid name is allowed; it is
not an enumeration of bundled adapters. The name does not select different
behavior or prove native provider compatibility.

Example: `"provider": "approved-index"`.

### `warmup.indexing.required`

- Type: boolean.
- Required: only for selected indexing.
- Default: none.

- `true` requires successful probe, preparation and source-backed query, in that
  order. Required indexing failure blocks the review.
- `false` allows absence or failure to warn instead. It does not establish index
  readiness or authorize a claim that indexing succeeded.

This is separate from `mcp[].required`. A connected server is not necessarily a
ready index.

Example: `"required": true`.

### `warmup.indexing.probe`

- Type: operation object with `call` and `resultSchema`.
- Required: only for selected indexing.
- Default: none.

Checks the configured indexing capability before preparation. The call must use
a selected connection and tool, and its result must match the configured schema.
Catalog presence alone does not pass this stage.

Use the [shared operation structure](#warmup-operation-properties).

### `warmup.indexing.indexOrReuse`

- Type: operation object with `call` and `resultSchema`.
- Required: only for selected indexing.
- Default: none.

Prepares an index or reuses one after a successful probe. Its result must match
the capture's `repository`, `head` and `sourceDirectory` identity and report one
of these actions:

- `"index"` reports preparing an index for the captured source.
- `"reuse"` reports reusing an index for that same identity.

These are result values, not additional configuration fields. The repository
identity is Redline's captured Git identity, not a forge URL. An existing database
alone does not establish suitability for the captured revision.

Use the [shared operation structure](#warmup-operation-properties).

### `warmup.indexing.query`

- Type: operation object with `call` and `resultSchema`.
- Required: only for selected indexing.
- Default: none.

Queries the prepared index after successful preparation. The result must match
the capture's `repository`, `head` and `sourceDirectory`, report `action: "query"`,
and supply a nonempty `matches` array of file-path strings. `"query"` is the only
accepted action for this stage.

Redline reads line 1 of the first match from captured source before accepting
query readiness. This witness does not attest every match or the entire index.

Optional result metadata can report `persistence` as `"shared"` for a reported
shared store, `"session-only"` for session-scoped storage, or `"unknown"` when its
lifetime is not known. `databasePath` can remain unknown or null. These are tool
observations, not configuration fields, proof of cross-process reuse, or
permission to open a reported database.

Use the [shared operation structure](#warmup-operation-properties). See
[optional indexing](../guides/mcp.md#optional-code-indexing) for source-checked
candidates and their limits.

## Result-schema properties

These properties belong inside an operation's `resultSchema`, and recursively
inside its property, item or additional-property schemas. They describe the tool
result, not extra Redline settings. All are optional; an empty schema object
accepts any JSON value within the enclosing bounds.

Object-specific, array-specific, string-specific and numeric constraints require
a matching declared `type`. Supported schemas validate without coercion, default
insertion or repair.

### `$schema`

- Type: string.
- Required: no.
- Default: omitted.
- Only accepted value: `"https://json-schema.org/draft/2020-12/schema"`.

Identifies the supported schema dialect. Another dialect string is rejected;
omitting this field does not enable another dialect.

Example: `"$schema": "https://json-schema.org/draft/2020-12/schema"`.

### `type`

- Type: string, or a supported nullable array of type strings.
- Required: no.
- Default: no type restriction.

All accepted type names are:

- `"object"` accepts a JSON object with named fields, not an array or null.
- `"array"` accepts an ordered JSON array.
- `"string"` accepts text without converting numbers or booleans to text.
- `"number"` accepts a finite JSON number, including a fractional value.
- `"integer"` accepts a finite JSON number without a fractional part.
- `"boolean"` accepts the JSON values `true` and `false`, not their string forms.
- `"null"` accepts the JSON value `null`.

A one-element type array is supported. A multi-element array must pair exactly
one non-null type with `"null"`, without duplicates. Arbitrary unions such as
`["string", "number"]` are unsupported.

Example: `"type": ["string", "null"]`.

### `title`

- Type: string.
- Required: no.
- Default: omitted.

A short schema label for readers. It does not constrain the result or create a
result field.

Example: `"title": "Readiness result"`.

### `description`

- Type: string.
- Required: no.
- Default: omitted.

Explains the expected result to readers. Text in this field is not an executable
check; use structural constraints for requirements that must be validated.

Example: `"description": "Reports whether the selected service is ready."`.

### `default`

- Type: any JSON value.
- Required: no.
- Default: omitted.

Documents a suggested value. It does not insert a missing property, replace null,
or make an otherwise invalid result pass.

Example: `"default": false`.

### `examples`

- Type: array of JSON values.
- Required: no.
- Default: omitted.

Documents illustrative values. An example does not become an allowed-value
restriction or supply missing output.

Example: `"examples": [{ "ok": true }]`.

### `enum`

- Type: nonempty array of distinct JSON values.
- Required: no.
- Default: no enumeration restriction.

Accepts only one of the values you list. The set belongs to your tool result;
there is no fixed Redline enumeration for this field. Entries must be distinct
by JSON value, not just object-key order.

Example: `"enum": ["ready", "unavailable"]`.

### `const`

- Type: any JSON value.
- Required: no.
- Default: no constant restriction.

Requires exactly that value. Use it when a readiness result must assert a
specific fact, rather than merely return a field of the correct type.

Example: `"const": true`, which rejects `false`.

### `properties`

- Type: map of field names to schema objects.
- Required: no.
- Default: no declared object fields.

Defines constraints for named object fields. Requires object type. Declaring a
property does not make it mandatory; use `required` for presence checks.

Example: `"properties": { "ok": { "type": "boolean" } }`.

### `required`

- Type: array of unique field-name strings.
- Required: no.
- Default: no required fields.

Requires those own fields to exist on an object. Requires object type. A missing
field is not supplied from a schema `default`.

When `additionalProperties` is `false`, each required field must also be declared
in `properties`.

Example: `"required": ["ok"]`.

### `additionalProperties`

- Type: boolean or schema object.
- Required: no.
- Default: undeclared object fields are allowed.

Requires object type. All supported forms are:

- `true` allows undeclared fields without an additional field schema.
- `false` rejects every undeclared field.
- A schema object validates every undeclared field's value against that schema.

It does not strip unknown fields from the tool result.

Example: `"additionalProperties": false`.

### `items`

- Type: schema object.
- Required: no.
- Default: no element-type restriction.

Applies the same schema to every array element. Requires array type. Tuple
schemas and boolean `items` schemas are not supported by the warmup subset.

Example: `"items": { "type": "string" }`.

### `minItems`

- Type: nonnegative integer.
- Required: no.
- Default: no minimum array length.

Requires at least this many elements. Requires array type. Use `1` to reject an
empty result array.

Example: `"minItems": 1`.

### `maxItems`

- Type: nonnegative integer.
- Required: no.
- Default: no schema-specific maximum array length.

Allows no more than this many elements. Requires array type. Zero permits only
an empty array. Enclosing result and run bounds remain separate.

Example: `"maxItems": 32`.

### `minLength`

- Type: nonnegative integer.
- Required: no.
- Default: no minimum string length.

Requires at least this many Unicode code points in a string. Requires string
type. It counts characters, not UTF-8 bytes.

Example: `"minLength": 1`.

### `maxLength`

- Type: nonnegative integer.
- Required: no.
- Default: no schema-specific maximum string length.

Allows no more than this many Unicode code points. Requires string type. It does
not replace byte budgets.

Example: `"maxLength": 256`.

### `minimum`

- Type: finite number.
- Required: no.
- Default: no lower bound.

Requires a number or integer greater than or equal to this value. Requires
number or integer type.

Example: `"minimum": 0`, which accepts zero.

### `maximum`

- Type: finite number.
- Required: no.
- Default: no upper bound.

Requires a number or integer less than or equal to this value. Requires number
or integer type.

Example: `"maximum": 100`, which accepts 100.

### `exclusiveMinimum`

- Type: finite number.
- Required: no.
- Default: no exclusive lower bound.

Requires a number or integer strictly greater than this value. Requires number
or integer type.

Example: `"exclusiveMinimum": 0`, which rejects zero.

### `exclusiveMaximum`

- Type: finite number.
- Required: no.
- Default: no exclusive upper bound.

Requires a number or integer strictly less than this value. Requires number or
integer type.

Example: `"exclusiveMaximum": 100`, which rejects 100.

### `multipleOf`

- Type: positive finite number.
- Required: no.
- Default: no multiple restriction.

Requires a numeric result to be an integer multiple of this value. Requires
number or integer type. Zero and negative divisors are invalid.

Example: `"multipleOf": 2`, which permits even integers.
