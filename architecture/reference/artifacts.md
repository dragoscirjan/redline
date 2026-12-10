---
docId: R05
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Artifact contracts and provenance

This reference owns engineering invariants. The [user artifact reference](https://github.com/dragoscirjan/redline/blob/main/docs/reference/artifacts.md) owns user-facing file/field explanations.

## Dependency inventory

| Artifact                                                  | Producer / use                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------- |
| `capture.json`, `source/`                                 | Git adapter; resolved identity, omission metadata and inert source   |
| `bundle/manifest.json`, `revisions.txt`, diffs/base files | Bundle builder; authoritative file selection/evidence                |
| `bundle/warmup.json`                                      | Warmup service; independently validated diagnostics for this capture |
| `reviews/<fileId>.json`                                   | Writer; retained file record and attempts                            |
| `reviews/review.json`                                     | Writer; authoritative aggregate                                      |
| `reviews/summary.json`                                    | Writer; derived compact aggregate                                    |
| `warmup.json`                                             | Final writer's run-root diagnostic copy, when available              |
| `reviews/*.md`                                            | Formatters; projections, never the source of reconstructed findings  |
| `reviews/provenance.json`                                 | Provenance builder; saved-file paths, byte counts and hashes         |

## Version boundaries

The current writer uses aggregate review version 4 and file-record version 6. The model's file envelope is version 4; it is not the persisted record. Capture/manifest use version 2. Warmup and provenance use version 1. Readers can admit specific older shapes; acceptance is defined by source parsers, not matching filenames.

## Identity and trust

The capture repository identity derives from the Git common-directory identity, not a public forge URL. Resolved base/head and fingerprints bind evidence to a run. Presentation validation rechecks identity, eligible records and source before writing.

The returned `ValidatedReviewProjection` is an in-memory token backed by frozen data. Serializing arbitrary JSON cannot forge it. Provenance instead inventories persisted bytes, checks inventory stability and returns the manifest's SHA-256 digest.

Provenance is not a signature, permission to publish, or implemented replay. `ReviewWriter.read` remains unimplemented. A partial write can leave JSON without Markdown/provenance; use [L09 write order](../lld/artifacts.md), not directory presence, to interpret completion.

## Historical and proposed contracts

Keep [replay/publication design](https://github.com/dragoscirjan/redline/blob/main/docs/contributing/design/replay-publication-contract.md) separate from current artifact writing. Proposed replay commands and forge authorization are not part of local review execution.

## Source and checks

- [`src/review/types.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/types.ts)
- [`src/review/document.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/document.ts)
- [`src/review/report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/report.ts)
- [`src/review/validated-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validated-report.ts)
- [`src/review/provenance.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/provenance.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
