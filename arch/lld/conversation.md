---
docId: L06
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-354 based on 12bc082"
status: implemented
---

# Native model/tool conversations

Owner: [H04 review execution](../hld/review.md).

`ModelConversation.run(binding, request, context)` returns schema-checked candidate JSON and usage metadata. It does not validate findings.

## Turn loop

1. `prepareConversation` validates the request and resolves offered tool aliases against the capture/session context.
2. Reserve a model call, requested output tokens and request/conversation bytes in the shared budget.
3. Call the injected driver's `generate`. Settle response bytes and known usage even when generation fails.
4. On final output, require candidate JSON, retain a checkpoint and return.
5. On native tool calls, resolve each offered alias and reserve each individual operation against the shared run budget and `context.toolAllowance` before sequential dispatch. Append tool results and continue with binding-local native state.

The local allowance belongs to the active file review or warmup, regardless of which captured path or MCP tool the call targets. The engine retains the file counter across retries/corrections; a new conversation does not grant another allowance. Local refusal propagates `BudgetFailure` without dispatching the refused operation, changing credentials or reasoning, or cancelling other file counters. Shared admission and response accounting remain on the original `RunBudget`.

A correctable captured-tool failure supplies safe result messages for all pending native calls, marks unexecuted calls as such, retains a checkpoint and returns control to the engine. It does not execute the rest of the rejected batch.

For a missing `read_file` path, `callCapturedTool` in `src/mcp/captured-source.ts` checks the head and source hashes. The requested path must have no admitted head hash. The current inventory and manifest must match their stored hashes, and the manifest must not require this path. Only then can `source-not-captured` use the file's one correction. Unsafe paths, lost admitted source, missing required source and unverifiable captures remain blocking. A search cannot skip admitted text that becomes binary or exceeds the capture limit.

## Native boundary

`OpenAiDriver` handles Chat Completions and Responses. It preserves native continuation/reasoning data and rejects continuation from another binding. Local schemas validate output and tool arguments regardless of provider formatting support.

Before dispatch, the driver checks every native call's arguments. If any fail, none of the batch runs. The recovery checkpoint supplies an error result for each call. `reviewCorrectionFeedback` in `src/review/retry-feedback.ts` distinguishes Chat and Responses argument paths from final document errors. A malformed final response after correction leaves the file omitted. Loopback cases in `src/application/local-review.integration.test.ts` cover both protocols.

The driver adds JSON-format instructions for portable/native JSON-object output. Responses uses native response items and encrypted reasoning inclusion; Chat uses message/tool-call history. These are not interchangeable histories.

`createClient` disables SDK retries and ambient authentication, allows only the selected POST destination, checks bytes/content type, rejects redirects and prevents selected-credential exposure. Effect cancellation reaches the request signal.

Next: [engine recovery](./file-review.md), [prompt order](../reference/prompts.md) and [shared limits](./execution.md).

## Source and checks

The issue-343 revision adds scoped admission in `src/application/budget.ts`, `src/model-runtime/conversation.ts` and `src/review/engine.ts`. Real Chat/Responses loopback tests cover batched calls, per-file isolation and shared retry lifetimes. The fixed links below identify the earlier verified source baseline.

- [`src/model-runtime/conversation.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.ts)
- [`src/model-runtime/conversation/contracts.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation/contracts.ts)
- [`src/model-runtime/drivers/openai.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai.ts)
- [`src/model-runtime/drivers/openai/transport.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai/transport.ts)
- [`src/model-runtime/conversation.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.integration.test.ts)
