---
docId: L06
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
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
5. On native tool calls, resolve each offered alias, reserve the tool call and dispatch sequentially. Append tool results and continue with binding-local native state.

A correctable captured-tool failure supplies safe result messages for all pending native calls, marks unexecuted calls as such, retains a checkpoint and returns control to the engine. It does not execute the rest of the rejected batch.

## Native boundary

`OpenAiDriver` handles Chat Completions and Responses. It preserves native continuation/reasoning data and rejects continuation from another binding. Local schemas validate output and tool arguments regardless of provider formatting support.

The driver adds JSON-format instructions for portable/native JSON-object output. Responses uses native response items and encrypted reasoning inclusion; Chat uses message/tool-call history. These are not interchangeable histories.

`createClient` disables SDK retries and ambient authentication, allows only the selected POST destination, checks bytes/content type, rejects redirects and prevents selected-credential exposure. Effect cancellation reaches the request signal.

Next: [engine recovery](./file-review.md), [prompt order](../reference/prompts.md) and [shared limits](./execution.md).

## Source and checks

- [`src/model-runtime/conversation.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.ts)
- [`src/model-runtime/conversation/contracts.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation/contracts.ts)
- [`src/model-runtime/drivers/openai.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai.ts)
- [`src/model-runtime/drivers/openai/transport.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai/transport.ts)
- [`src/model-runtime/conversation.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.integration.test.ts)
