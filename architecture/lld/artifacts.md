---
docId: L09
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Persistence and presentation

Owner: [H05 validated results](../hld/results.md).

`ReviewWriter.write(document, destination, redaction)` accepts a result plus its capture/bundle and selected secrets. It does not trust a previously parsed document without rechecking source.

## Before the first write

`validateReviewForPresentation` parses the aggregate, redacts selected credentials and removes suggestions that redaction would make unfaithful. It verifies output containment, capture identity, eligible-file coverage, source digests, findings, impact, aggregate findings, synthesis and verdict.

It returns a frozen presentation value behind a validated projection token. CLI and file formatters accept that projection, not arbitrary model prose.

## Write order

| Order | Output                                                   |
| ----- | -------------------------------------------------------- |
| 1     | `reviews/<fileId>.json`                                  |
| 2     | `reviews/summary.json`, then `reviews/review.json`       |
| 3     | Run-root `warmup.json`, when diagnostics exist           |
| 4     | Per-file Markdown, then summary/review Markdown          |
| 5     | `reviews/provenance.json` and returned provenance digest |

Each file uses exclusive temporary creation followed by a non-overwriting hard link. Atomicity is per file, not across the whole run. JSON already written survives a later Markdown or provenance failure. Interruption can leave a partial inventory.

`createProvenance` hashes admitted files, checks file identity/stat consistency and rechecks the inventory. It records saved bytes, not a signature, sandbox guarantee or permission to publish.

The CLI renders the returned projection; progress is a separate observer. `--verbose` changes presentation, not review execution. No projection means report files may be absent.

See [artifact contracts](../reference/artifacts.md), [failure traces](../walkthroughs/failures.md) and [finalization deadlines](./execution.md). `ReviewWriter.read` remains unimplemented.

## Source and checks

- [`src/review/validated-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validated-report.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
- [`src/review/provenance.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/provenance.ts)
- [`src/reporter/cli/format.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/reporter/cli/format.ts)
- [`src/reporter/format.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/reporter/format.integration.test.ts)
