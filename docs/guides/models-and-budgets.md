# Choose models and budgets

Start with a working [private configuration](../get-started/configuration.md).
Choose the protocol, endpoint, capabilities and controls before running a review.
Configuration is trusted input, not a setting supplied by reviewed files or tools.

::: warning Source export and spend
Model calls send review source and tool results to the selected endpoint and may
incur charges. Approve the destination and total permitted work first. Increasing
budgets allows more work; it does not guarantee completion, quality or price.
:::

## Choose a supported protocol

The active driver is `openai`. Select one native API explicitly:

| Protocol                  | Use                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `openai-chat-completions` | Non-streaming Chat Completions, including supported compatible endpoints           |
| `openai-responses`        | Native Responses with binding-local continuation and supported reasoning summaries |

Keep the endpoint's API root in `baseURL`, not a full Chat/Responses resource URL.
For example, OpenAI uses `https://api.openai.com/v1`. OpenRouter Chat uses
`https://openrouter.ai/api/v1` with `provider: "openrouter"` and the Chat protocol.
Choose that service's actual model ID and credential reference. A provider label
does not select another SDK, discover a model or enable automatic fallback.

Explicit trusted local/private HTTP or HTTPS endpoints are allowed. Approve
source and credential placement for that endpoint yourself; HTTP is not encrypted.
URLs cannot contain user information, a query or a fragment. Redirects fail
rather than forwarding credentials to a different destination.

For Responses, change `protocol` to `openai-responses` and declare only controls
the selected model supports. Responses requests use `store: false` and retain
native encrypted reasoning in memory for continuation. That request setting is
not an independent provider-retention guarantee.

## Use a local model without a paid key

`redline init` starts with a provider-selection menu, defaulting to Local model.
Hosted choices use bundled API-key/token provider data generated from Pi's
pinned development library, rather than a hand-maintained subset. This reuses metadata only. It does not replace the
model engine or implement additional native APIs. Unsupported entries remain
visible but disabled. The `openai` driver names the SDK/wire protocol, not a
requirement for an OpenAI account.
Use your installed server's API root and exact model ID. No-auth servers use
`credential.kind: "none"`, without a dummy key. Authenticated local or private
servers can instead select an explicit environment-variable reference.

Initialization does not download a model, discover its effective context window,
or test compatibility. Check the server's actual configured context, leave output
headroom, and size the run controls below accordingly. Chat compatibility alone
does not establish native tools, Responses, reasoning, or structured-output support.
Generated defaults leave these capabilities undeclared unless explicitly chosen.
The two roles initially use the same binding, with no silent cloud fallback.
Configured MCPs can still access networks separately from model inference.

## Declare controls truthfully

A capability is your assertion of model support, not a live probe. Match
`capabilities` to the chosen endpoint/model, then request optional controls in
that binding's `controls` object. Unsupported declarations or controls fail;
Redline does not switch models or silently disable reasoning.

- To select effort, include the value in `reasoningEfforts` and set
  `controls.reasoning.effort`. Supported identifiers are `none`, `minimal`, `low`,
  `medium`, `high`, `xhigh` and `max`. Not every model accepts every value.
- Responses summaries use `auto`, `concise` or `detailed`, declared in
  `reasoningSummaries` and selected through `controls.reasoning.summary`. Chat
  does not support this summary control.
- Temperature is optional and requires `capabilities.temperature: true`.
  Omission does not select a default temperature or reasoning effort.
- Declare `tools: true` only if the model supports the offered function tools.
  Capture tools read immutable source. Optional external MCP tools need their own
  [permission and disclosure approval](./mcp.md).

The `warmup` and `review` roles can select different explicitly configured
bindings, but a conversation never silently migrates between them. Two protocols
or endpoints behind this driver still constitute one SDK family.

## Select native JSON-object output

The root `outputMode` defaults to `"portable-json"`. It sends a schema instruction
without setting a native response format. The returned document must still be raw
JSON with the full required structure. Fenced JSON is rejected, not stripped.

For a Chat model/endpoint with native JSON-object support, set root
`"outputMode": "json-object"` and add `"jsonObject": true` to the capabilities of
every selected warmup/review binding. Both declarations are needed. Keep other
capabilities and reasoning controls unchanged unless you explicitly choose new
supported controls.

This selects `response_format: { "type": "json_object" }` for every warmup and
file-review turn. It enforces requested JSON syntax, not the complete local
schema or source checks. Responses is not supported for this profile mode.
`strictJson: true` alone does not select strict output; native strict-schema
output is a module capability, not a local-review profile option.

If `model-output-schema` reports missing fields such as `impactAnalysis`, inspect
saved rejections. More tokens do not enforce field presence. At most one
corrective continuation per file shares the configured attempts and run budget.
Redline does not insert missing content or fall back to another output mode.

## Size the run budget for the target

The default whole run has two minutes, 20 model calls, 50 tool calls and 20,000
output tokens. Each binding defaults to 4,096 output tokens per request and a
30-second request deadline. See the [complete defaults](../reference/configuration.md#defaults)
for byte, concurrency and attempt limits.

Warmup needs model work before file reviews. Each eligible file needs at least
one model call, and tools, retries and correction can need more. A 25-file target
cannot finish under 20 calls; its minimum is 26 before any continuation.

To permit a larger bounded batch, add only the settings you approve to the root
configuration. This example replaces three run limits and keeps other defaults:

```json
{
  "run": {
    "maxModelCalls": 100,
    "maxOutputTokens": 100000,
    "timeoutMs": 600000
  }
}
```

This is a fragment to merge into your existing file, not a complete
configuration. A deterministic 25-file fixture completes under this profile;
that is not a live cost, timing or worst-case token guarantee.

`run.timeoutMs` covers setup, capture, warmup, reviews and finalization. A binding's
`controls.limits.timeoutMs` covers each model request. For a slow model, change
both if needed. For example, a 3,000,000 ms request deadline and 6,000,000 ms run
deadline permit 50-minute requests inside a 100-minute run. Networking and
provider limits can still end a request earlier. The effective retry deadline
adds `review.timeoutIncrementMs` but never exceeds remaining run time.

All concurrent files, attempts, corrections and tool continuations share the
same original run allowance. A request reserves its full selected output cap
before dispatch. Only known unused tokens are refunded; unknown usage retains
the reservation. This is not an input-token or monetary cap. A binding's selected
request cap must not exceed the whole-run output-token limit.

Configured time/call/token/byte budgets, concurrency and attempts have no extra
Redline policy ceiling beyond safe-integer representation. Positive integers up
to `Number.MAX_SAFE_INTEGER` are accepted; `run.maxToolCalls` and
`review.timeoutIncrementMs` also permit zero. Capture, schema, path and evidence
bounds remain separate. Higher token caps do not increase byte limits, call
limits or deadlines.

## Keep tool work in the same allowance

The review acquires each configured MCP connection once and shares it across
model calls. It adds no separate MCP resource quota, operation timeout or
lifetime. Noisy or slow trusted servers can therefore consume host resources
until cancellation or the run deadline. Captured tools launch no subprocess.
Returned envelopes and conversations still consume configured run budgets.
The legacy `toolTimeoutMs` and `maxToolResultBytes` inputs no longer limit tools.

Read [MCP access](./mcp.md) before adding a connection. After a run, inspect
[coverage and diagnostics](./results.md) before adjusting a limit or authorizing
another paid attempt.
