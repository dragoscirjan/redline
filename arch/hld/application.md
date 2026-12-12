---
docId: H01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-311 based on b1b4469"
status: implemented
---

# Application control and trust

The CLI owns startup. `createLocalReviewLayer` supplies concrete dependencies; `createReviewLayer` implements `ReviewApplication.review`. A presentation observer can receive progress, but cannot change execution or results.

## Responsibilities and contracts

| Owner                    | Input                                                                                | Output/state                                       |
| ------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| CLI/configuration loader | Explicit Git target, external trusted configuration, selected environment references | Validated request/configuration; signal controller |
| Composition              | Request, configuration, injected services                                            | Scoped capture and MCP sessions; shared run budget |
| Review engine            | Capture bundle, policy, context, tools                                               | File records and aggregate review document         |
| Writer                   | Document, capture destination, redaction values                                      | Validated projection and artifact references       |

Configuration defines one model and selects tools. Reviewed files, model output and tool results are data, not permission to change configuration, output destinations or publication authority. Model and MCP credentials stay selected per binding/connection; no global credential swapping is required.

## Lifecycle and failure boundaries

The application resolves the one configured model and its credential once, captures Git state, loads the bundle/policy, opens tools, runs warmup, reviews files and writes artifacts inside an Effect scope. Warmup, file reviews and their continuations use that same resolved binding and configured controls. There is no phase-specific model selection or fallback. Capture scratch metadata and owned MCP resources close when the scope exits.

Preparation failure can produce blocked file records after capture. Capture/bundle/policy failure occurs before that fallback exists and may produce no final report. The outer deadline also covers finalization; it can return a deadline status without a projection.

The budget starts when composition constructs `RunBudget`, after CLI configuration preflight. It is shared across warmup and file reviews, not recreated for each file.

See [startup](../lld/startup.md), [budgets and cancellation](../lld/execution.md), [immutable inputs](./inputs.md) and [validated output](./results.md).

## Source and checks

The single-model changes in issue #311 are based on `b1b4469`. The fixed source links below identify the preceding baseline.

- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/application/review.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/review.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
