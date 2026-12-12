---
docId: L07
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-311 based on b1b4469"
status: implemented
---

# Per-file review and recovery

Owner: [H04 review execution](../hld/review.md).

`ReviewEngine.reviewChange` filters eligible manifest files and uses `Effect.forEach` with configured file concurrency. A blocked run reuses completed records where available and marks remaining files omitted.

## One attempt

`attempt` uses the run's already resolved model binding, loads authoritative source, selects captured/related context and builds the prompt. Its timeout is the smaller of remaining run time and the configured model timeout plus the attempt increment. It calls the conversation, parses impact/file output, reloads evidence and validates candidates.

A valid file record contains accepted findings, rejected candidates, impact/context limits and attempt diagnostics. Context requests have no action-owned follow-up implementation; unresolved requests omit the file.

![File attempt and recovery decisions](/diagrams/file-review.svg)

The diagram summarizes engine decisions. Every return to an attempt still consumes the original allowances.

## Retry versus correction

- Fresh retry handles classified transient failures within `review.maxAttempts`. It can start without a checkpoint; provider/transport errors are not all retryable.
- Corrective continuation requires a credential-safe checkpoint. It adds targeted feedback while preserving native history. At most one correction is allowed, and it also counts toward max attempts.
- Ordinary document finalization can remove tools. A rejected serialized captured-tool plan can reoffer only already offered captured routes. Rejected JSON is never converted into an executable call.

An unrepairable response, exhausted attempts, missing source or budget failure leaves an omitted record. Report retention is bounded to 4 MiB; exhausted retention also creates omissions. Completed-file observations let deadline fallback preserve finished work.

After all records, the engine derives coverage, findings, synthesis and verdict. See [validation](./validation.md), [error classification](../reference/errors.md) and [concurrency/deadlines](./execution.md).

## Source and checks

The single-model changes in issue #311 are based on `b1b4469`. The fixed source links below identify the preceding baseline.

- [`src/review/engine.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/engine.ts)
- [`src/review/attempt.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/attempt.ts)
- [`src/review/retry-feedback.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/retry-feedback.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
