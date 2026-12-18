---
docId: L10
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-352 based on 12bc082"
status: implemented
---

# Budgets, concurrency and cancellation

Owner: [H01 application control](../hld/application.md), [H04 review execution](../hld/review.md).

## One shared allowance

`RunBudget` starts its clock at construction, after configuration preflight. Warmup discovery, model turns, tool calls, witnesses, retries and file reviews share it.

`reserve` synchronously admits a call and charges model/tool counts, requested output tokens and request/conversation bytes. `record` settles response bytes and usage once. Known unused output tokens can be released; unknown usage remains unknown and retains the reservation. Cost is not estimated.

Every run has a deadline (two hours by default) and a per-conversation byte bound (8 MiB). Model calls, output tokens and cumulative request and response bytes have independent optional quotas. `RunBudget` always accounts for them. It checks each configured quota without synthesizing limits for omitted fields. Each model request also has its own output, request and response limits. Capture, prompts, schemas and artifacts have separate safety bounds.

## Local tool-operation ownership

`ToolAllowance` in `src/application/budget.ts` owns only a scope, finite limit and used count. Composition allocates one warmup allowance from `warmup.maxToolCalls`; `ReviewEngine.reviewChange` allocates one file allowance from `review.maxToolCallsPerFile` before entering that file's retry loop. Both default to 100. `reviewFile` allocates the same kind of file allowance for its standalone invocation. No local counter copies the run deadline, tokens or bytes.

`ConversationContext.toolAllowance` identifies the active task, not the source path read by its tool. Warmup startup discovery, conversation operations, captured query witnesses and post-warmup review catalogs share the warmup counter. Every tool in a native batch is admitted individually. File counters survive fresh retries and native corrective continuations; concurrent files have independent counters.

`RunBudget.reserve(input, toolAllowance)` validates and checks all shared admission limits before debiting the local count, then updates global accounting in the same synchronous Result evaluation. A global refusal spends no local count. A local refusal spends no global call/request-byte allowance and does not cancel the run. `record` still settles admitted work exactly once.

A file refusal carries `scope: file` numeric diagnostics and is nonretryable for that file. Remaining files may continue under shared limits. Startup warmup exhaustion yields blocked diagnostics and `warmup-tool-calls`; later catalog exhaustion becomes an explicit aggregate preparation failure without overwriting the create-only warmup artifact.

## Parallelism and recovery

Files run at `review.concurrency`, four by default. Native calls within one model response dispatch sequentially. MCP sessions are reused across file conversations. Shared budget mutations are synchronous, preventing concurrent callers from independently spending the same allowance.

In the #323 working tree, `RunBudget` attaches numeric refusal evidence to
`BudgetFailure` and saves numeric limits and pending output tokens in snapshots.
`ModelConversation` notifies the engine after budget admission, before dispatch;
the engine records the request count and per-response cap with each attempt.
A token refusal does not queue or retry waiting for other reservations to settle.
Its snapshot can therefore differ from the final ledger. The reporting changes
do not alter admission, limits or owner-selected reasoning. Public artifact and
report tests live in `src/reporter/diagnostics.integration.test.ts`.

The engine uses the same configured model timeout for every attempt, capped by remaining run time. Native SDK retries are disabled. Neither retry nor correction resets the run ledger.

## Deadline and cleanup

Composition reserves up to one second, or one tenth of the configured timeout when smaller, for finalization within the original deadline. Work timeout interrupts model/tool work and builds fallback records using completed observations.

The outer timeout also covers capture and artifact writing. If it interrupts finalization, the result can be `deadline-exhausted` without a projection. Saved files are not proof that finalization completed.

The CLI races review execution against SIGINT and SIGTERM. A signal interrupts the review fiber. The CLI waits for cleanup, finishes progress and returns exit code 130. When the review finishes first, the signal listeners are removed. Interruption reaches Git processes, SDK requests and owned MCP work, marks the budget cancelled and releases scoped scratch metadata and sessions. Owned stdio cleanup terminates its process group, escalating when necessary.

See [failure traces](../walkthroughs/failures.md) and [errors/statuses](../reference/errors.md).

## Source and checks

At issue #352, `src/application/local-review.integration.test.ts` exercises 20 and 50 files with one warmup request, a tool continuation and a retry per file. The 50-file case accounts for 151 model requests and 50 tool calls. The loopback service omits file-review usage, so those requests retain their full output reservations. This proves accounting and coverage, not provider latency or review quality. Colocated budget tests also exercise explicit quotas and admission under concurrency. The fixed links below identify the previous verified source revision.

- [`src/application/budget.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/budget.ts)
- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/model-runtime/conversation.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/conversation.ts)
- [`src/mcp/transports.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/transports.ts)
- [`src/application/budget.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/budget.test.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
