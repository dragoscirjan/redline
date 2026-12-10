---
search: false
---

# Native OpenAI driver module

Implemented module and retained evidence.

Use the module API to execute one native OpenAI model turn. [#255](https://github.com/dragoscirjan/redline/issues/255) implements Chat Completions and Responses with the official `openai@7.65.0` SDK. `src/model-runtime/drivers/openai.ts` stays the entrypoint. Provider-private state, transport, schema checks, tests and wire fixtures live in `src/model-runtime/drivers/openai/`; shared contracts stay at `src/model-runtime/`. See the [entrypoint/dependency-folder layout](./architecture.md#entrypoints-and-dependency-folders). SDK and wire types remain inside the driver boundary.

::: warning Not a review command
The [local review CLI](../get-started/first-review.md) now composes this driver with capture, warmup, validation and artifacts. RPC remains unavailable. `OpenAiDriver` does not execute tools, run a conversation, validate findings against Git evidence, or publish a report. The separate [direct-SDK/Effect conversation module](./conversations.md) now executes trusted tool calls and returns candidate JSON. Pi Durable remains unimplemented. This is one SDK family, not the concurrent mixed-family review required by #258.
:::

## Verify the module without credentials

Use the approved [contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development). From the repository root, run:

```bash
mise run typecheck
mise exec -- pnpm exec vitest run src/model-runtime package.integration.test.ts --coverage.enabled=false
```

The expected result is passing module and installed-package tests. They start owned loopback HTTP servers and use the real SDK against distinct Chat and Responses routes. Installed Node and Bun packages execute both protocols and cancel active HTTP work. No live model, paid service, real credential, or contributor repository is used as a review target.

## Construct an explicit binding and request

Only trusted application code may select bindings and request controls. Keep private configuration outside reviewed repositories and resolve only the selected credential at that boundary. Do not derive models, endpoints, capabilities, credentials, limits, or output policy from reviewed source, tool output, or model text.

This illustrative input matches the public module types. It constructs an Effect but does not start a server or execute a request:

```typescript
import { OpenAiDriver } from "./src/model-runtime/drivers/openai.ts";
import type { ModelRequest, ResolvedModelBinding } from "./src/model-runtime/types.ts";

const binding: ResolvedModelBinding = {
  id: "review",
  driver: "openai",
  protocol: "openai-chat-completions",
  provider: "loopback",
  baseURL: "http://127.0.0.1:12345/v1",
  model: "fixture-model",
  credential: { kind: "none" },
  capabilities: {
    tools: false,
    strictJson: false,
    temperature: false,
    reasoningEfforts: [],
    reasoningSummaries: [],
  },
};
const request: ModelRequest = {
  messages: [{ role: "user", content: "Synthetic input." }],
  tools: [],
  output: { mode: "text" },
  maxOutputTokens: 128,
  limits: { timeoutMs: 2_000, maxRequestBytes: 65_536, maxResponseBytes: 65_536 },
};
export const operation = new OpenAiDriver().generate(binding, request);
```

The import paths above are relative to the repository root. These are composition modules, not new CLI flags or stable npm root exports. Execute the Effect only when the selected endpoint and disclosure are authorized. A real call sends the supplied message/tool/schema data to that endpoint and may incur provider charges.

`parseModelBinding()` and `parseModelRequest()` in `src/model-runtime/contracts.ts` validate runtime data. The driver validates inputs again before dispatch. Required settings have no inferred defaults; unknown fields fail rather than becoming arbitrary SDK options. The [local configuration contract](./design/local-review-contract.md) now implements explicit role bindings and selected environment references outside the reviewed repository.

### Binding and capability rules

- Choose `openai-chat-completions` or `openai-responses` explicitly. `provider` is a trusted service identifier, not a different SDK or an automatic API selector. The driver does not move a conversation to another binding after a failure.
- Supply an explicit HTTP/HTTPS API root. Local/private endpoints are permitted when selected by trusted configuration. URLs containing user information, query credentials, or fragments are rejected. Requests may reach only the exact derived native resource URL; redirects are not followed.
- `credential: { kind: 'none' }` sends no authorization header. API-key mode uses `{ kind: 'api-key', value: selectedSecret }` and sends Bearer authentication only to that selected destination. Never use publication credentials here or put secrets in URL paths, binding metadata, source files, or CLI arguments.
- `capabilities()` returns `source: 'declared'`. It reports trusted declarations within the adapter's supported controls, not a provider probe or proof of model support. Undeclared requested controls fail before dispatch. A provider can still reject a declared control, which remains a failed turn rather than a silent downgrade.
- Streaming, hosted tools, arbitrary SDK options, alternate auth schemes, background/deferred polling, and multimodal input are not implemented. Native function tools carry object parameter schemas; the driver returns validated calls for the caller to dispatch, without executing them.

### OpenRouter Chat compatibility

Non-streaming Chat tool-call objects may include an output-only `index`. The parser accepts it only as a safe integer from 0 to 255 and discards it before building native continuation. Call IDs still own routing and pending-result matching. Tool names, arguments, call counts and every other native field retain their existing validation. Unknown fields and invalid indices remain rejected.

For a complete [private local configuration](../get-started/configuration.md), select `driver: "openai"`, `protocol: "openai-chat-completions"`, `provider: "openrouter"` and `baseURL: "https://openrouter.ai/api/v1"`. Choose the model, credential reference and supported controls explicitly. This is the existing OpenAI SDK driver, not a new SDK family or an automatic provider fallback.

The Chat parser accepts the documented OpenRouter `reasoning` string and `reasoning_details` array, including null values. Details support `reasoning.text`, `reasoning.summary` and `reasoning.encrypted`, with bounded text/data, IDs, format, index and text signatures. It preserves those fields in binding-local native continuation, including opaque encrypted strings. The existing `reasoning_content` alias remains supported. Unknown variants, unknown fields, wrong types and exceeded limits fail closed. Reasoning metadata is not source evidence and does not enter the authoritative review report.

Deterministic CLI/SDK loopbacks and installed Node/Bun checks prove these response and continuation shapes. They do not prove live compatibility or review quality for every OpenRouter model. In the first observed failed live run, warmup recorded only `invalid-output`; the raw response was not retained, so its exact rejection cause is not established. A later owner-approved, source-free probe reproduced a separate formatting problem: the model wrapped otherwise schema-valid JSON in Markdown fences. That earlier probe used 725 tokens. A later owner-approved three-call source-free check used 2,222 tokens with the selected model, high reasoning and existing limits. The forced inert function-call response contained a valid offered name/argument object plus numeric `index` metadata, which the old parser rejected as an unexpected field. The compatibility fix is covered by offline SDK and real-dispatch regressions. No tools executed during the live probes, and no full live review was run after this fix. These observations do not establish general model quality or complete live review acceptance.

For Chat endpoints that explicitly support native JSON-object output, the [local profile](../guides/models-and-budgets.md#select-native-json-object-output) can select `outputMode: "json-object"` and declare `capabilities.jsonObject: true`. Portable mode remains the default. Do not silently normalize fenced output or switch modes after a provider failure.

## Preserve reasoning and structured output

Omitting `reasoning` leaves native reasoning settings unspecified. The driver never forces reasoning off to fit a token budget. An explicitly selected effort is forwarded unchanged as Chat `reasoning_effort` or Responses `reasoning.effort`, provided the binding declares it. Supported effort values are `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`; this list is not a claim that every model accepts them.

Responses also supports declared `reasoning.summary` values `auto`, `concise`, and `detailed`. Chat summaries fail as unsupported even if a binding incorrectly declares them. Temperature is forwarded only when explicitly requested and declared. The caller must select a truthful model capability profile; the driver does not disable reasoning to make another control work.

| Output policy                             | Behavior                                                                                                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ mode: 'text' }`                        | Return text and validated native function calls. No JSON coercion.                                                                                                                                        |
| `{ mode: 'strict-json', name, schema }`   | Require declared native schema support and a compatible schema, send the native strict format for the selected API, and validate final text locally.                                                      |
| `{ mode: 'portable-json', name, schema }` | Add an explicit schema-format instruction without claiming native enforcement; validate final text locally. This mode is never an automatic fallback.                                                     |
| `{ mode: 'json-object', name, schema }`   | Require declared `jsonObject: true`, Chat protocol and an object-root schema. Send native `response_format: { type: 'json_object' }`, retain the schema instruction and validate the full schema locally. |

Schemas use a bounded structural subset of JSON Schema 2020-12 through Zod `4.6.7`. The shared adapter preserves JSON Schema semantics, including strict required fields, Unicode code-point lengths and structural enum/const equality. It does not coerce data, insert defaults, strip unknown fields or silently ignore unsupported keywords. Supported constraints cover types, properties, required fields, additional properties, array items, enum/const, numeric/string/array bounds, and annotations such as title/description. Required fields can be absent from `properties` when additional properties permit them. A required undeclared field with `additionalProperties: false` fails before dispatch. `multipleOf` supports positive integer divisors only; fractional divisors fail as `invalid-request` before dispatch rather than using floating-point tolerance. Remote references, regexes, formats, combinators, and executable validators are rejected before a request. The supplied schema is not rewritten to make a provider accept it.

Native JSON-object output does not require the stricter all-properties-required schema shape. Optional fields still receive normal local schema validation. Undeclared support, Responses bindings and non-object roots fail before dispatch. Declaring the capability alone does not select the mode. Provider rejection is a failure, not permission to retry in portable mode.

Native strict output additionally requires a root object. Every object, including objects nested through array items, must declare `properties`, list every property in `required`, and set `additionalProperties: false`. Arrays need an item schema. Incompatible strict schemas fail before dispatch; optional or open objects can still use explicitly selected portable mode. Generated portable instructions apply only to the current wire request, before conversation history. They do not enter continuation state, accumulate across turns, or remain after a switch to text mode. Caller-supplied policy messages remain unchanged.

When Responses marks assistant messages as `final_answer`, only their text forms the normalized answer and final JSON. Commentary remains in native continuation history. Unphased responses retain their aggregate-text behavior.

Final JSON must parse and satisfy the schema exactly. Fenced JSON, missing/wrong fields, and disallowed additional fields remain rejected, never silently repaired. A recoverable failure can retain a private, in-memory native checkpoint for the caller's bounded corrective continuation. The driver still makes only one request per invocation; invalid JSON never becomes a successful response. Native function declarations explicitly use `strict: false`; native strict-function enforcement is not an advertised control. Function-call arguments must still parse, match an offered tool, and satisfy the full parameter schema locally. A tool-call turn is not final JSON output and does not trigger another model call automatically.

## Continue one binding without losing native state

A response contains normalized text, tool calls, native finish metadata, usage, and an opaque `ModelContinuation`. Pass that continuation back unchanged with only the new messages or tool results. Tool-result messages have `role: 'tool'`, `callId`, and string `content`. All pending call IDs must be answered exactly once before the next model turn.

The continuation is bound to the selected binding identity, endpoint, protocol, model, provider, credential mode, and declared capabilities. The actual secret is not part of its fingerprint or state. A mismatched binding or invalid state fails before dispatch. There is no silent protocol switch or cross-binding state transfer.

Responses explicitly uses `store: false` and requests encrypted reasoning content. This is the requested API setting, not an independently verified provider retention guarantee. It carries native output items forward rather than relying on `previous_response_id`. Supported state preserves encrypted reasoning, reasoning summaries/content, function call IDs, and assistant `phase`. Chat carries assistant function calls and the supported `reasoning_content`, `reasoning` and `reasoning_details` extensions forward. Unsupported native content, including non-empty annotations or multimodal output, fails rather than being silently discarded.

::: warning Sensitive internal state
Continuation, text, and tool results may contain reviewed source and private reasoning data. They are not public reports, telemetry, or durable run authorization. The driver does not persist them. A future writer must apply the broader redaction and provenance rules before persistence or publication. Recovery and Pi Durable storage are not implemented here.
:::

## Bounds, cancellation, and failures

| Limit                  | Accepted bound                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Canonical messages     | 1 to 256 at the neutral parser. Assembled native input must leave at least one free item below the 256-item continuation cap; predictable overflow fails before dispatch.                                                                                                                                                            |
| Function tools         | Unique names of 1 to 64 letters, digits, underscores, or hyphens; no separate Redline tool-count ceiling.                                                                                                                                                                                                                            |
| Maximum output tokens  | Owner-selected positive safe integer. Redline imposes no fixed token-policy ceiling. Provider/model limits still apply and may reject the selected value; Redline does not silently clamp it.                                                                                                                                        |
| Turn timeout           | Owner-selected positive safe-integer milliseconds, with no fixed two-minute ceiling. Effect owns the deadline and handles durations beyond the native timer range. Late results fail; the enclosing review's remaining time can still stop a request sooner.                                                                         |
| Request/response bytes | Owner-selected positive safe integers, with no fixed 4 MiB ceiling. The selected limits govern neutral envelopes and actual wire bodies; messages, outputs and native history do not impose an extra byte ceiling.                                                                                                                   |
| Native continuation    | At most 256 native items, within the selected request-byte allowance. Escaped state must fit a complete minimum neutral follow-up envelope with the same controls and all pending tool-result IDs. Larger follow-up input and further native items still need their own allowance. No truncation or context compaction is performed. |
| Schemas                | At most 512 schema nodes, depth 12, and 128 properties per schema object, within the overall request bound.                                                                                                                                                                                                                          |
| JSON data              | At most 20,000 nodes and depth 32; individual arrays have at most 4,096 elements.                                                                                                                                                                                                                                                    |

Configured timeouts, byte budgets and token allowances accept positive safe integers up to `Number.MAX_SAFE_INTEGER`; that is a representation requirement, not a spending policy. SDK request/response timers do not impose a second deadline: the driver uses the SDK's public raw-response API and the existing credential-safe transport under Effect cancellation. External providers, proxies and platform networking can still end a connection independently, so a large timeout is not a completion guarantee.

SDK automatic retries are disabled. One `generate()` invocation makes at most one native request. A shared Effect driver instance can serve concurrent bindings without swapping global credentials. The dispatch transport reconstructs allowed headers, does not forward ambient SDK credentials/custom headers, and rejects invalid JSON content types or UTF-8. Caller Effect interruption reaches the active HTTP request. These are per-turn controls. The [conversation module](./conversations.md#budget-semantics) composes them with a shared run allowance; the local application now applies that allowance across capture, warmup, review and finalization.

`ModelFailure` exposes a bounded code, optional numeric HTTP status, and any already-observed normalized usage/native finish metadata. Refused, incomplete, schema-invalid, and late turns must not lose known billed usage. If usage was omitted or no valid envelope was received, counters remain unknown, not zero or estimates. The conversation coordinator now reserves each attempt, retains unknown output-token reservations and aggregates known failed-turn usage without resetting its shared allowance.

Codes distinguish `invalid-binding`, `invalid-request`, `unsupported-control`, `provider`, `transport`, `timeout`, `invalid-response`, `output-schema`, `refusal`, `incomplete`, and `credential-exposure`. Credential inspection bounds cumulative JSON-decoding work relative to the input size. A `credential-exposure` failure can indicate a match or that inspection could not establish absence within this allowance. Neither case permits recovery history to retain the rejected content. Native and structured-output rejections also carry optional `rejection` metadata. Its fixed `subcode` distinguishes native field/type/value/limit checks, envelope/finish/tool/continuation checks, transport checks, JSON syntax and JSON Schema validation. `path` locates the native field or decoded JSON instance. Tool-argument paths start at the native arguments field and continue inside the decoded object. Schema failures retain normalized `schemaPath` and `keyword` values and a trusted-schema `missingProperty` when a required field is absent. `rejection` remains the first issue; optional `rejections` holds at most eight safe Zod issues. Raw Zod messages, inputs and unrestricted error details are not retained. Unknown native field names are not copied; arbitrary JSON map keys become `*`. Paths are limited to 512 characters and omitted if unsafe or over the limit. Metadata containing the selected model credential is omitted. Known finish metadata survives even when usage validation fails. Private recovery state is not enumerable and never enters JSON artifacts. Selected credentials are checked after JSON decoding, including before a schema-invalid answer can be retained for correction. Errors do not expose raw SDK bodies, headers, messages, or causes. Requests/responses that contain the selected API key in model data fail instead of modifying native text or continuation data. Credential scans cover the complete byte-bounded parsed transport data without recursive call-stack growth, and check normalized JSON/tool arguments after decoding. Source evidence validation remains a separate core responsibility.

## Configuration migration and remaining evidence

The earlier module-only deliverable did not choose configuration or CLI migration. The owner subsequently approved the [local review contract for #262](./design/local-review-contract.md). The CLI now requires explicit external configuration and resolves exact selected environment references. It does not discover legacy configuration, map legacy flags or use ambient SDK credentials. This does not activate other execution profiles, SDK families or publication.

Configuration management under issue #305 is separate from model execution.
`src/cli/config.ts` registers `init`, `config init`, `config get`, and `config set`.
`scripts/generate-provider-catalog.js` reads provider names, API-key/token
availability, API metadata and URLs from the exactly pinned Pi development
library. `mise run config:catalog` regenerates
`src/cli/provider-catalog.generated.ts` and
`src/cli/provider-models.generated.ts`; the configured test command checks that
both snapshots are reproducible and current. The model snapshot contains only
IDs and names and is loaded lazily for interactive model selection. Generation
makes no network requests or auth calls. `src/cli/provider-catalog.ts` consumes
only the bundled data.
Pi's SDK is absent from the installed runtime, and its existing package guard is
unchanged. Catalog exports are data, not provider executors. They do not resolve
auth, refresh catalogs, read credential stores or invoke models. Configuration maps compatible
metadata to the existing Chat/Responses protocols. Unsupported native API entries
remain visible but disabled. The model-driver implementation, contracts, binding
selection and Effect composition are unchanged. Engine selection, including any
future evaluation of Effect's AI packages, is outside this configuration task.

Local remains the default choice and prompts for its endpoint; explicit flags
may override catalog defaults without endpoint discovery. Provider and model
pickers use case-insensitive name/ID filters. Unknown/local models use a custom
ID; `--model` bypasses interactive model selection. Credential-variable names
are requested after model selection, without reading their values. Guided
selection, text and confirmation use `@clack/prompts` on stderr. Cancellation returns without
saving, and an owned abort signal reaches prompts on SIGTERM. Neither catalog
nor prompt dependencies own model execution or MCP work.
`configurationPath` in `src/application/configuration.ts` selects the same explicit
or default file for these commands and review. `parseConfiguration` applies shared
defaults and validation without resolving credentials. Only `loadConfiguration`,
called during review, resolves selected references and enforces the reviewed
repository's canonical exclusion boundary.

`src/application/configuration-file.ts` reads bounded captured text, validates
stored data, and excludes runtime credential state from the effective projection.
Initialization writes a private complete temporary file before publishing with
an exclusive hard link. Existing targets and concurrent creators cannot be
clobbered. Explicit edits validate the full sparse result and atomically rename
a private temporary file over the selected resolved path. File-operation failures
propagate safe diagnostics rather than raw I/O errors or values. Initialization,
inspection, editing, and help do not create an Effect review scope, connect MCPs,
or invoke a model. These commands do not introduce a new schema or runtime.

Tests prove deterministic native SDK loopback behavior, failure/byte/cancellation controls, and real installed Node/Bun calls. They do not prove live-provider support for a model profile, provider billing, review quality, complete review budgeting, mixed SDK families, Docker execution, RPC, publication, or Pi Durable recovery. Live/paid checks and broader runtime activation require separate approval.
