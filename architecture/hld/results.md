---
docId: H05
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Validated results

A model response is a candidate. Redline accepts a finding only after checking its identity, shape, coordinates and evidence against captured inputs.

## Result flow

`parseImpactCandidate` separates the file envelope and impact analysis. `FileReviewValidator` validates candidate findings; `validateSourceEvidence` checks supporting citations. Remediation produces deterministic guidance from accepted source spans.

The engine aggregates file records into coverage, findings, synthesis and a deterministic verdict. The writer then reloads/rechecks the capture and result before creating a presentation projection and saving output.

| Value                | Meaning                                                        |
| -------------------- | -------------------------------------------------------------- |
| Candidate JSON       | Model-generated claim, still untrusted                         |
| Validated finding    | Accepted claim with source-checked trigger/support             |
| Review document      | Aggregate file records, coverage and limitations               |
| Validated projection | In-memory permission to render the checked result              |
| Provenance manifest  | Inventory of saved files and hashes, not publication authority |

## Failure and certainty

Rejected candidates and unresolved context requests prevent complete file coverage. An omitted file is not clean. Unrelated context omissions are reported separately.

Source checks cannot attest exhaustive inspection, model quality or the truth of every claimed relationship. Independent finding/fix verification is disabled. Local synthesis limits are not evidence that publication occurred.

[Evidence validation](../lld/validation.md) owns acceptance details. [Persistence/presentation](../lld/artifacts.md) owns write order and partial failures. Use [statuses](../reference/statuses.md) and [artifact contracts](../reference/artifacts.md) for lookup.

## Source and checks

- [`src/review/engine.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/engine.ts)
- [`src/review/report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/report.ts)
- [`src/review/validated-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validated-report.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
- [`src/reporter/format.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/reporter/format.integration.test.ts)
