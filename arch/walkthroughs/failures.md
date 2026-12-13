---
docId: W03
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Failure paths and surviving output

These are source-backed synthetic traces, not executed incident reports. [R03](../reference/errors.md) owns diagnostic identifiers; [R04](../reference/statuses.md) owns exit mappings.

## Required warmup failure

A required connection fails, or required selected indexing never produces valid query evidence. Warmup diagnostics/readiness block the gate. Composition does not offer normal review tools. The engine emits omitted records and a failed run. If finalization succeeds, reports explain the required limitation; exit is 1.

Failed optional probes instead warn. They do not prove readiness, but do not alone block the gate.

## Transient model error versus bad evidence

A provider 503 becomes a retryable model-attempt diagnostic. The engine may start another attempt under the configured attempt count and original budget. There is no SDK retry/failover.

Wrong changed-line evidence is a validation failure. With a safe checkpoint, the engine can send targeted correction feedback once. Without successful correction, the candidate is rejected and the file omitted. Other eligible files can still finish.

## Shared deadline

The application interrupts work before the outer deadline to leave its finalization reserve. Completed-file observations survive into fallback; unfinished records remain omitted. A successful fallback write records `deadline-exhausted`.

If the outer deadline interrupts writing, the returned result may have no projection. Do not infer completion from a partial artifact directory.

## Artifact or presentation failure

The writer validates before writing. A failure there produces no newly authoritative report. Later Markdown/provenance failure leaves earlier JSON intact, but the CLI reports failure. A failed progress observer is different: it is ignored and cannot alter the review result.

Capture failure has its own cleanup: it removes output it created. After successful capture, later review failures do not erase the capture or completed report files.

See [file recovery](../lld/file-review.md), [persistence](../lld/artifacts.md) and [cancellation ownership](../lld/execution.md).

## Source and checks

- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/review/attempt.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/attempt.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
