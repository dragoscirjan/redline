---
docId: H04
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-311 based on b1b4469"
status: implemented
---

# Review execution

The review engine owns file attempts. The conversation executor owns model/tool turns within one binding. The native driver owns provider serialization and response interpretation. These are separate loops with one shared budget.

## Control and data

`reviewChange` selects manifest entries marked `reviewed` and runs them with configured file concurrency. For each file, `attempt` loads authoritative context, assembles the prompt, uses the run's already resolved model binding and calls `ModelConversation.run`.

The conversation sends a native model request. A tool response causes validated dispatch and another turn with native continuation. A final response becomes candidate JSON, not yet a finding. The engine validates it and decides whether to finish, retry or request one correction.

## State ownership

| Owner            | Retained state                                                         |
| ---------------- | ---------------------------------------------------------------------- |
| Engine/file task | Attempt history, safe correction checkpoint, file outcome and findings |
| Conversation     | Current model request, tool results and turn counters                  |
| Driver           | Binding-local native history and reasoning/continuation data           |
| Application      | Shared sessions, budget and completed-file map                         |

Progress events observe these state changes. Observer failures do not change authoritative results.

Only native OpenAI Chat and Responses are active. Two protocols through the same SDK are not two SDK families. There is no provider failover, result-cache reuse or independent verifier in this path.

Read [native turns](../lld/conversation.md), [file attempts](../lld/file-review.md), [execution bounds](../lld/execution.md) and [prompt assembly](../reference/prompts.md). Candidate acceptance belongs to [validated results](./results.md).

## Source and checks

The single-model changes in issue #311 are based on `b1b4469`. The fixed source links below identify the preceding baseline.

- [`src/review/engine.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/engine.ts)
- [`src/model-runtime/conversation.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.ts)
- [`src/model-runtime/drivers/openai.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/drivers/openai.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
