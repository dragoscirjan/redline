# Run a bounded model/tool conversation

Use `ModelConversation.run()` to execute one binding-local conversation through a native driver and the existing tool dispatcher. [#243](https://github.com/dragoscirjan/redline/issues/243) implements this direct-SDK/Effect module. It returns schema-checked candidate JSON, not a validated review.

::: warning Module API, not a review command
The [warmup module](./warmup.md) now consumes this executor for validated diagnostics and service gating. The [local review application](./index.md) now consumes this executor and adds trusted configuration, finding validation and artifacts. RPC and publication remain unimplemented. The executor itself does not activate Pi Durable, persistence, recovery or live providers. `PiDurableConversation` remains an explicit scaffold. See the [separate durable integration proposal](./runtime-contracts.md).
:::

## Prepare trusted inputs

Use the approved [contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development). These are repository-relative composition modules, not stable npm root exports or new CLI flags.

Before executing an Effect:

1. Select an explicit [model binding and output policy](./model-drivers.md) in trusted application code. Resolve only its selected credential. Never use publication credentials.
2. Obtain an immutable [captured revision](./capture.md). Supply it through `ToolExecutionContext`, not through model-selected paths.
3. For MCP tools, connect and discover the selected servers inside an outer Effect scope. Follow the [MCP permissions, credentials and security warnings](./mcp.md). Local MCP tools are unsandboxed and can access files, processes and networks.
4. Construct one `RunBudget` for the enclosing operation and share it with each conversation. Its original deadline starts at construction. Do not construct a fresh allowance for another stage or an application retry.
5. Supply explicit conversation limits and tool aliases. Each alias maps to one trusted capture or MCP route. A model selects only an offered alias and validated arguments; it cannot select a connection, executable, endpoint, credential, policy or budget.

The caller owns the captured revision and injected sessions. Acquire and release them through their existing APIs. Conversation cancellation interrupts active SDK/dispatcher work, but does not close unrelated caller resources. The outer scope releases its owned MCP sessions on success or failure. Start the shared budget before acquisition when that setup must consume the same elapsed allowance. The shared MCP client has no separate default lifetime or resource quota. Its wire counters are distinct from conversation envelope accounting; the conversation's counters do not claim to measure connection setup or a complete review pipeline.

## Construct a conversation

This example defines an operation for a caller with an explicit binding, captured source and MCP client. It offers only captured-source reads and needs no MCP sessions. The function constructs an Effect; it does not execute it or contact a model.

```typescript
import { Effect } from "effect";
import { RunBudget } from "./src/application/budget.ts";
import { McpClient } from "./src/mcp/client.ts";
import { ToolDispatcher } from "./src/mcp/tools.ts";
import { ModelConversation } from "./src/model-runtime/conversation.ts";
import { OpenAiDriver } from "./src/model-runtime/drivers/openai.ts";
import type { ConversationRequest, ResolvedModelBinding } from "./src/model-runtime/types.ts";
import type { CapturedRevision } from "./src/revision-source/types.ts";

export function candidateOperation(
  binding: ResolvedModelBinding,
  capture: CapturedRevision,
  mcp: McpClient,
  budget: RunBudget,
) {
  const request: ConversationRequest = {
    version: 1,
    messages: [{ role: "user", content: "Read synthetic.txt if needed and return a candidate." }],
    tools: [
      {
        definition: {
          name: "read_source",
          description: "Read caller-selected lines from the captured source.",
          parameters: {
            type: "object",
            properties: {
              path: { type: "string" },
              startLine: { type: "integer", minimum: 1 },
              endLine: { type: "integer", minimum: 1 },
            },
            required: ["path", "startLine", "endLine"],
            additionalProperties: false,
          },
        },
        route: { kind: "capture", name: "read_file" },
      },
    ],
    output: {
      mode: "portable-json",
      name: "candidate",
      schema: {
        type: "object",
        properties: { answer: { type: "string" } },
        required: ["answer"],
        additionalProperties: false,
      },
    },
    maxOutputTokens: 256,
    limits: {
      timeoutMs: 2_000,
      maxRequestBytes: 65_536,
      maxResponseBytes: 65_536,
    },
  };
  return Effect.scoped(
    new ModelConversation().run(binding, request, {
      driver: new OpenAiDriver(),
      tools: new ToolDispatcher(),
      toolContext: { capture, mcp, sessions: new Map() },
      budget,
    }),
  );
}
```

A caller creates the shared allowance with explicit limits, for example:

```typescript
import { RunBudget } from "./src/application/budget.ts";

export const budget = new RunBudget({
  timeoutMs: 10_000,
  maxModelCalls: 4,
  maxToolCalls: 8,
  maxOutputTokens: 1_024,
  maxRequestBytes: 262_144,
  maxResponseBytes: 262_144,
  maxConversationBytes: 131_072,
});
```

Construct this budget immediately before the enclosing operation, not at application startup. Executing `candidateOperation` sends supplied messages, schemas, captured-source results and native history to the selected model endpoint. Obtain endpoint/disclosure authorization before execution; real providers may charge for it. No example selects a model, endpoint or credential implicitly.

For an MCP alias, use `route: { kind: 'mcp', connectionId, name }` and supply the matching, already-discovered session in `toolContext.sessions`. Offer a schema compatible with that selected tool. The dispatcher still validates permissions and actual tool arguments/results. An alias grants no additional access.

## Read the result and failures

A successful `ConversationResult` has `version: 1`, `kind: 'candidate'`, schema-checked `candidate`, selected `bindingId`, provider-reported `model` and `nativeFinish`, local `turns`, `toolCalls`, `toolErrors`, `requiredCapabilityFailure`, and the cumulative `budget` snapshot.

`toolErrors` counts MCP tool-error results passed back to the model. `requiredCapabilityFailure` reflects the injected MCP client's readiness state, including earlier required failures. A terminal candidate does not clear either condition or establish complete review coverage. The later review coordinator must validate evidence, omissions and required capabilities before rendering authoritative JSON.

The executor snapshots the binding, controls and route map. It forwards reasoning unchanged, passes opaque native continuation unchanged, and answers each pending call with its original ID. Tool calls in one conversation execute in native batch order. Different file conversations can call the same MCP session concurrently without a global dispatcher queue. No context truncation, compaction, binding fallback or reasoning downgrade occurs.

Explicit `strict-json`, `portable-json` and supported Chat `json-object` policies remain caller-selected. Malformed final JSON fails validation without silent repair. The local review coordinator can use the ephemeral `onCheckpoint` callback and `ConversationRequest.continuation` to continue the same native history with safe validation feedback. This preserves the binding, original instructions, rejected answer, tool results and selected reasoning. Checkpoints are not artifacts, durable state or validated review results. Before replay, the review coordinator checks history against all selected credentials, including decoded JSON content; unsafe history stops correction.

Correctable JSON/schema and candidate/source-validation failures share at most one corrective continuation per file and the existing per-file attempt allowance. Whole-document JSON/schema, document-parser and file-identity corrections with a safe checkpoint and no pending tool-result messages are finalization-only: they retain native history, prior tool results, output mode and reasoning, but offer no tools. Tool-argument corrections and candidate/source-evidence reinspection retain the configured tools. A finalization correction still needs a complete, validated document; it cannot insert missing findings, impact metadata or evidence. The coordinator supplies up to eight safe Zod issues, including missing-field names, and fixed candidate-validation guidance. Schema-invalid offered-tool argument batches are not dispatched; each pending ID receives a fixed `tool-arguments-invalid` result before correction. Captured-tool argument errors found during dispatch, such as an invalid line range, also support correction. Results from already completed calls remain in the native history. The failed call receives a safe error result, and remaining calls in that batch receive `not-executed` results without dispatch. This uses the same single correction allowance. Transport failures remain separate errors. Standalone `run()` does not invent a correction allowance, and no retry, correction or extra finalization turn can bypass shared budgets or cancellation.

Failures remain errors, never empty candidates. `ModelFailure` retains the driver's bounded codes and observed usage. `BudgetFailure` distinguishes deadline, cancellation, model/tool call, output-token, request/response-byte and conversation-growth failures. `ConversationFailure` distinguishes invalid input/response and model/dispatcher failure. Legacy per-tool timeout/result-size failure codes remain readable in older artifacts. Tool dispatch failures retain an allowlisted `tool.code` and an application-owned alias in `tool.name`. For example, `capture_read_file` with `invalid-line-range` identifies a rejected captured-file range. JSON attempts retain this optional diagnostic, and CLI and Markdown reports explain it. Legacy `conversation-tool` records without these fields cannot identify the original cause. Raw SDK/MCP error bodies, tool arguments, connection names and causes are not added to these diagnostics. Read the shared budget after failure to inspect cumulative accounting.

Missing source, capture-integrity failures, transport failures and exhausted run-wide budgets remain blocking. There is no independent default MCP transport, attempt or lifetime allowance to exhaust. Returned result envelopes still consume the application's run budget. These failures do not receive a fresh allowance and remain distinct from correctable captured-tool argument errors.

## Budget semantics

`RunBudget` has no inferred limits. Every limit is a safe integer. `maxToolCalls` may be zero; other limits must be positive. There are no fixed Redline ceilings on configured call, token, byte or time budgets beyond `Number.MAX_SAFE_INTEGER`, which preserves exact integer accounting. Effect handles long deadlines without overflowing a native timer. Model-request limits remain separately selected by the owner; the earlier of the request deadline and remaining run time still applies. The deprecated `toolTimeoutMs` and `maxToolResultBytes` fields are optional and accepted for configuration compatibility, but no longer restrict MCP or captured-tool work. Use the existing run-wide budgets instead.

| Allowance              | Accounting                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deadline               | One monotonic deadline from budget construction. One outer Effect timeout covers the conversation, including tools and finalization. Configured model-request timeouts can end model work earlier; tools have no separate default deadline.                                                                                                                                                                      |
| Calls                  | Reserve before invoking the driver or dispatcher. Failed and interrupted attempts remain charged. SDK automatic retries remain disabled.                                                                                                                                                                                                                                                                         |
| Output tokens          | Reserve the full owner-selected `maxOutputTokens` before each model attempt. Defaults are recommendations, not token ceilings. Refund only known unused output tokens. Unknown output usage retains the full reservation. Provider-reported overrun fails and retains representable observed accounting. Unsafe accounting blocks further work rather than rounding. This is not an input-token or monetary cap. |
| Request/response bytes | Sum UTF-8 bytes of serialized neutral model requests, dispatcher calls, model responses and tool-result envelopes. Repeated history and continuation count again. These are not wire-byte or billing measurements. Configured model-driver bounds remain independently enforced; the CLI adds no separate MCP transport-byte cap.                                                                                |
| Conversation growth    | Check serialized live request plus response state and accumulated tool messages, including terminal state. This is a conservative data-size bound, not a JavaScript heap measurement.                                                                                                                                                                                                                            |

Schema-rejected responses with a retained private checkpoint charge its known serialized response/recovery bytes. Other failed/interrupted operations without a neutral result add no response-envelope bytes; that does not mean they transferred no bytes or incurred no charge. Usage finalizers run even during interruption and preserve known usage from failed native turns. Unobserved input/output/total/cached/reasoning counters remain `null`; an unknown summand makes that aggregate counter unknown. `unknownModelCalls` counts attempts without known output-token usage. Cost stays `null`, with no invented pricing or estimates.

Reservation objects belong to one budget and can be settled only once. `snapshot()` remains readable after failure/deadline. It includes attempts, reserved output tokens, byte totals, peak conversation bytes, usage, pending model attempts, cancellation and remaining time. Cancellation is sticky for further reservations. Use the caller's parent Effect scope/signal to interrupt concurrent work; a budget snapshot is not a cancellation controller or recovery authorization.

## Verify without live services

From the approved repository root:

```bash
mise run typecheck
mise exec -- pnpm exec vitest run src/application/budget.test.ts src/model-runtime/conversation.test.ts src/model-runtime/conversation.integration.test.ts package.integration.test.ts --coverage.enabled=false
```

The tests use the real selected SDK and MCP SDK over owned loopback servers. They cover multi-turn Chat/Responses, pending tool IDs, native reasoning, captured-source dispatch, malformed output, tool errors, unknown usage, call/token/byte/growth bounds, deadlines, cancellation and owned-session cleanup. Offline-installed Node/Bun packages execute the same native model/MCP conversation.

These checks do not prove live-provider quality, billing accuracy, complete Git-to-JSON reviews, concurrent mixed-SDK acceptance, Docker execution, RPC, publication, durable recovery or production activation. Those retain their separate implementation and approval gates.
