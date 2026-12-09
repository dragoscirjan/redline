---
docId: L05
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Warmup, indexing and the gate

Owner: [H03 tools and context](../hld/context.md).

Warmup is a diagnostic model/tool conversation, not training or a review. `WarmupService.run` snapshots trusted inputs, checks the shared budget and binds observations to the capture identity.

![Selected indexing observations during warmup](/diagrams/warmup.svg)

The sequence shows selected indexing, not the disabled path. Diagnostic component probes may also be offered.

## Observations

Warmup discovers relevant/required catalogs. Its diagnostic slots are `cgc`, `gitnexus`, `sequential-thinking` and `context-mode`; these names do not make those tools mandatory. `prepareWarmupTools` offers zero-argument aliases for configured probes and selected index operations. The trusted configuration supplies the underlying arguments.

Each operation runs at most once. Prepare requires successful probe; query requires successful prepare. Results must match their configured schema. Prepare/query also verify repository, head and captured-source directory. A successful query must name captured evidence; Redline reads the first matched file as a witness before accepting readiness.

Preparation records whether the provider indexed or reused state. Persistence/database-path metadata is observed, not a promise that Redline owns a database.

## Gate and persistence

`warmupGate` blocks when model diagnostics are invalid/failed, required MCP capability fails, or required selected indexing is not ready. Optional failed component probes and optional indexing failures warn.

Composition additionally checks required connections and MCP readiness before review. A failed gate yields omitted file records, not a clean result. The report is validated/redacted and written to `bundle/warmup.json`; finalization can add the run-root copy.

Indexing disabled means no index operations. Selected MCP indexing does not activate the unimplemented `CodeContextProvider` methods.

Next: [prompt context](../reference/prompts.md), [file conversations](./conversation.md) and [warmup failure](../walkthroughs/failures.md).

## Source and checks

- [`src/application/warmup.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup.ts)
- [`src/application/warmup-tools.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup-tools.ts)
- [`src/review/warmup-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/warmup-report.ts)
- [`src/application/warmup-witness.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup-witness.integration.test.ts)
