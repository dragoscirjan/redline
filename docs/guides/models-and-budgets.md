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

Set `driver: "openai"` in the root `model` object, including for compatible local
servers. Select the protocol that your endpoint supports:

| Protocol                  | Use                                                                        |
| ------------------------- | -------------------------------------------------------------------------- |
| `openai-chat-completions` | Non-streaming Chat Completions, including supported compatible endpoints   |
| `openai-responses`        | Responses with conversation continuation and supported reasoning summaries |

Keep the endpoint's API root in `baseURL`, not a full Chat/Responses resource URL.
For example, OpenAI uses `https://api.openai.com/v1`. OpenRouter Chat uses
`https://openrouter.ai/api/v1` with `provider: "openrouter"` and the Chat protocol.
Choose that service's actual model ID and credential reference. A provider label
does not change the selected protocol, check model availability, or enable automatic fallback.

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
Hosted providers supply their default URLs, while unsupported entries remain
disabled. The `openai` setting does not require an OpenAI account: compatible
local servers can use it too.
Use your installed server's API root and exact model ID. No-auth servers use
`credential.kind: "none"`, without a dummy key. Authenticated local or private
servers can instead select an explicit environment-variable reference.

Initialization does not download a model, discover its effective context window,
or test compatibility. Check the server's actual configured context, leave output
headroom, and size the run controls below accordingly. Chat compatibility alone
does not establish native tools, Responses, reasoning, or structured-output support.
Generated defaults leave these capabilities undeclared unless explicitly chosen.
Every phase uses the one configured model, with no silent cloud fallback.
Configured MCPs can still access networks separately from model inference.

## Declare controls truthfully

A capability is your assertion of model support, not a live probe. Match
`capabilities` to the chosen endpoint/model, then request optional controls in
the model's `controls` object. Unsupported declarations or controls fail;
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

Warmup, file reviews, tool continuations, retries and corrections use the same
configured model, endpoint, credential, capabilities and controls. Redline does
not accept `roles`, multiple model configurations, or per-phase model overrides.

## Select native JSON-object output

The root `outputMode` defaults to `"portable-json"`. It sends a schema instruction
without setting a native response format. The returned document must still be raw
JSON with the full required structure. Fenced JSON is rejected, not stripped.

For a Chat model/endpoint with native JSON-object support, set root
`"outputMode": "json-object"` and add `"jsonObject": true` to the capabilities of
the configured model. Both declarations are needed. Keep other
capabilities and reasoning controls unchanged unless you explicitly choose new
supported controls.

This selects `response_format: { "type": "json_object" }` for every warmup and
file-review turn. It enforces requested JSON syntax, not the complete local
schema or source checks. Responses is not supported for this profile mode.
`strictJson: true` alone does not select strict output; native strict-schema
output is not available through the review configuration.

If `model-output-schema` reports missing fields such as `impactAnalysis`, inspect
saved rejections. More tokens do not enforce field presence. At most one
corrective continuation per file shares the configured attempts and run budget.
Redline does not insert missing content or fall back to another output mode.

## Size the run budget for the target

Redline reviews up to four files at a time for up to two hours. By default,
there is no cumulative cap on model calls, output tokens or traffic. A long
review can cost more than a short one. Set explicit quotas before you run if
you need to limit usage.

For 20 to 50 eligible files, allow at least 21 to 51 model calls for one warmup
call and one request per file. A tool result needs another model turn. With
one tool continuation and one retry per file, 50 files need 151 calls.
Additional tool rounds can increase this count.

Each model request has five minutes and up to 100,000 output tokens. The same
timeout applies to both attempts per file. The remaining run time can end a
request sooner. Setup, capture, warmup and finalization also take time.
If your endpoint limits parallel requests, reduce `review.concurrency`.
Check the model's output limit before starting. If it is below 100,000,
set `model.controls.maxOutputTokens` to a supported value. Redline sends the
cap unchanged. The model can finish with fewer tokens.

A model request and a single conversation each have an 8 MiB limit. A model
response has a 2 MiB limit. Byte limits do not measure the model's token
context window. See the [configuration reference](../reference/configuration.md#defaults).

To set a total call or token limit, merge the fields you need into your
configuration. This example permits up to 200 model calls, subject to a
separate output allowance:

```json
{
  "run": {
    "maxModelCalls": 200,
    "maxOutputTokens": "500k"
  }
}
```

All files share these limits. Redline reserves each request's full output cap
before dispatch and refunds only known unused tokens. Four concurrent requests
can reserve 400,000 tokens. With unknown usage, 500,000 tokens cover only
five requests at 100,000 tokens each, even with a
200-call limit. Omit the token quota if you only want a call limit.
A token quota must cover at least one request. It does not cap input tokens
or price.

Output tokens include the model's reasoning, not only its visible answer. A
`length` finish means the response ran out of space before it could complete.
Inspect `model.controls.maxOutputTokens` for that failure. A shared-token refusal
instead concerns `run.maxOutputTokens`, including outstanding reservations.
Concurrent requests hold their full allowances until usage is known. A refused
request does not wait for those allowances to clear, so a file can remain omitted
even when final output usage is below the run limit. Review both settings before
authorizing more spend; Redline does not change reasoning or limits for you.

Reports record the active limits and the usage at the time of a refusal.
Redline does not track model pricing or your provider balance. A token-limit
refusal is not an account-balance error.

Configured time/call/token/byte budgets, concurrency and attempts have no extra
Redline policy ceiling below `9007199254740991`. Positive integers up
to that value are accepted. `review.maxToolCallsPerFile` and
`warmup.maxToolCalls` also permit zero. Capture, schema, path and evidence
bounds remain separate. Higher token caps do not increase byte limits, call
limits or deadlines.

## Keep tool work in the same allowance

Each file has 100 tool operations by default. `review.maxToolCallsPerFile`
counts operations for the active file review, even
when a tool reads another file or searches the repository. Retries and corrective
continuations share that counter. Exhaustion omits that file explicitly; other
files can continue within the remaining shared run budgets. Initial supplied
review context is not itself a model-requested tool call.

Warmup has its own allowance of 100 operations. `warmup.maxToolCalls`
covers setup catalogs, warmup operations and query
witnesses independently of file work. Each admitted tool in a batch counts
separately. These are operation counts, not counts of model/tool conversation
rounds or guarantees of review quality.

The review acquires each configured MCP connection once and shares it across
model calls. It adds no separate MCP resource quota, operation timeout or
lifetime. Noisy or slow trusted servers can therefore consume host resources
until cancellation or the run deadline. Captured tools launch no subprocess.
Returned envelopes and conversations still consume configured run budgets.

Read [MCP access](./mcp.md) before adding a connection. After a run, inspect
[coverage and diagnostics](./results.md) before adjusting a limit or authorizing
another paid attempt.
