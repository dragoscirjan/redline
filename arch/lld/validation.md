---
docId: L08
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Evidence and remediation validation

Owner: [H05 validated results](../hld/results.md).

## Candidate acceptance

`parseImpactCandidate` requires impact analysis, then sends the file envelope to `parseFileReviewDocument`. The engine reloads authority for findings and caller citations before validation. A changed authority digest invalidates the attempt.

`FileReviewValidator.validateFinding` requires:

- An eligible text file and permitted finding classification.
- Both endpoints on changed lines of the selected diff side.
- Byte-identical evidence at the start line, including indentation.
- Trigger coordinates matching captured source at the selected base/head revision.
- Source-valid supporting spans. Current findings reject graph references because no authoritative graph provenance is supplied.

Supporting citations need an admitted captured source, valid revision/range and exact start-line evidence. Whitespace, multiline evidence and wrong-line matches have distinct diagnostics. A graph/query match cannot replace these checks.

`validateCandidates` retains safe rejections, deduplicates exact findings and rejects conflicting classification/severity claims with the same trigger/root-cause identity.

## Impact and guidance

Caller evidence must target captured head source. A claimed checked impact becomes partial when selected indexing is unavailable or its successful query was not observed in that file conversation. Valid caller citations alone do not prove complete caller coverage.

`buildRemediation` constructs fix guidance from accepted source. A suggested replacement becomes a diff only when the authoritative span is within bounds and the proposed text differs. It does not execute, apply or independently verify a fix.

Rejected candidates and unresolved context prevent complete coverage. See [file recovery](./file-review.md), [final revalidation](./artifacts.md) and [status semantics](../reference/statuses.md).

## Source and checks

- [`src/review/report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/report.ts)
- [`src/review/source-evidence.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/source-evidence.ts)
- [`src/review/impact.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/impact.ts)
- [`src/review/remediation.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/remediation.ts)
- [`src/review/validation.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validation.test.ts)
