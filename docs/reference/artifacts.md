# Artifact reference

Every review uses a new output directory outside the reviewed repository.
Without `--output`, Redline generates one under `~/.local/state/redline/reviews/`
and shows its path in the terminal report. See [CLI defaults](./cli.md#review-syntax).
Artifacts can contain sensitive captured source and model context. Keep them
private. Read [results](../guides/results.md) for interpretation and
[security](./security.md) before sharing any content.

## Files and versions

| Path under output                     | Contents                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `capture.json`                        | Version-2 immutable Git identity, selection, inert links and capture coverage                          |
| `source/`                             | Bounded regular captured head files, including binary source; no symlink targets or submodule contents |
| `bundle/manifest.json`                | Authoritative version-2 changed-file manifest, eligibility and diff/base references                    |
| `bundle/revisions.txt`                | Resolved base/head object IDs matching capture and manifest                                            |
| `bundle/diffs/`, `bundle/base-files/` | Authoritative per-file patches and required base contents                                              |
| `bundle/raw/`, `bundle/commits/`      | Bounded Git change/history records                                                                     |
| `bundle/warmup.json`                  | Validated warmup diagnostics when that stage can persist them                                          |
| `warmup.json`                         | Run-root copy of completed version-1 warmup diagnostics, when available                                |
| `reviews/<fileId>.json`, `.md`        | Version-6 file records and their Markdown projections                                                  |
| `reviews/summary.json`, `.md`         | Version-4 execution summary and projection                                                             |
| `reviews/review.json`, `.md`          | Version-4 authoritative aggregate review and projection                                                |
| `reviews/provenance.json`             | Version-1 inventory of authoritative capture, bundle, source and aggregate bytes                       |

New runs emit these versions. Existing saved artifacts are not rewritten.
Older records can lack diagnostics that cannot be reconstructed after the fact.
A capture bundle or warmup report alone is not a completed review.

## Aggregate review fields

`reviews/review.json` has `version: 4` and `kind: "local-review"`.

| Field                   | Meaning                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `status`                | `completed`, `incomplete`, `failed`, `cancelled` or `deadline-exhausted` execution              |
| `identity`              | Captured `repository`, `base` and `head`; working-tree targets can use synthetic commits        |
| `runtime`               | `kind: "direct-sdk-effect"` and the one model's binding/driver/protocol/provider/model identity |
| `policy`                | Active policy ID and digest, not a publication authorization                                    |
| `findingScope`          | Selected existing `defects` or `defects-and-risks` scope                                        |
| `records`               | Full file records, including attempts and rejected candidates                                   |
| `findings`              | Aggregate source-validated findings with trigger file IDs and paths                             |
| `files`                 | File IDs, paths, outcomes and finding IDs                                                       |
| `coverage`              | Completion, manifest/reviewed/omitted totals, exclusions and detailed facets below              |
| `limitations`           | Safe `code`, `required` and `message` records                                                   |
| `rejectedCandidates`    | Rejections with stage, code, reason and file identity                                           |
| `verdict`               | Derived status and reasons; distinct from execution status                                      |
| `warmup`                | Validated warmup report or `null`                                                               |
| `usage`                 | Shared run-budget snapshot, reservations and known/unknown usage                                |
| `synthesis`             | Cross-file root-cause groups, representative findings and budget/duplicate/conflict decisions   |
| `cache`, `verification` | `status: "disabled"` for result reuse; verification `"disabled"`                                |
| `base`, `head`          | Aggregate captured revision fields                                                              |

New runs keep the version-4 `runtime.bindings` array shape, but it contains exactly
one model identity. It is report metadata, not a multi-model configuration setting.
Warmup and all file attempts use that same model.

The verdict vocabulary includes `mergeable`, `mergeable-after-verified-fixes`,
`human-decision-required`, `inconclusive` and `blocked`. The vocabulary does not
activate independent verification or verify supplied fixes. A completed execution
can be blocked by a validated defect. Do not treat any verdict as merge authority.
Synthesis decision names such as `publish` are report-selection metadata, not
proof of a remote publication operation.

### Coverage

Read `coverage.complete`, `manifestFiles`, `reviewedFiles`, `omittedFiles`,
`excludedFiles` and `capture` before interpreting an empty findings list.
Detailed coverage facets use `status`, `required` and `reason`; statuses include
`not-applicable`, `completed`, `incomplete` and `unavailable`.

Facets include files, changed symbols, context sources, specialist/inspection
coverage, code intelligence, graph queries, impact traversals, relationships,
truncation, remediation, fix verification and optional follow-up/publication
coverage. Their presence does not mean every feature ran. Read the recorded
status and required flag. Missing changed-symbol attestation and disabled
verification retain explicit explanations.

Capture coverage separates `omittedRequiredSourceFiles` and
`omittedContextSourceFiles`; their sum is `omittedSourceFiles`. Required changed
source omissions block completion. Unrelated context omissions remain visible
but do not alone block otherwise complete required reviews. They do not prove
that omitted callers or tests are absent.

### File records and findings

A file record identifies `fileId` as six decimal digits, `path`, `bindingId`,
optional `sourceDigest`, `outcome: "clean" | "findings" | "omitted"`, optional
`reason`, `findings`, `rejectedCandidates`, `attempts`, context and optional
`impactAnalysis`. An omitted outcome requires a nonempty reason; completed file
reviews may omit it or use an empty string.

Each finding contains classification, category, dimensions, severity, confidence,
a trigger side/range/evidence, supporting citations, impact path, behavioral
contract, failure scenario, reachability, root cause, impact, blast radius,
reversibility, assumptions, counter-evidence, uncertainty and fix/test guidance.
Published finding records can include a `suggestion` diff and `fixPrompt`.
`verification` and `remediationStatus` do not allow model-claimed independent
confirmation. Proposed changes remain unapplied and unverified.

The active file-review policy is `redline-file-review/v14`; it retains v13's
review criteria with updated response/tool guidance. Saved v13 policy identities
remain accepted by the parser. Policy identity is not proof of semantic quality.

## Source-validation limits

Both trigger endpoints must be changed lines on the stated authoritative diff
side. `LEFT` uses base source; `RIGHT` uses head source. Trigger evidence must
match the exact start line without the diff marker or LF terminator. Indentation,
BOM and a preceding CR remain significant. A citation's start-line evidence does
not claim that every interior line of its range was quoted.

Supporting evidence must resolve from captured base/head bytes. Graph identities
can select candidates but cannot establish source authority. The local
integration supplies no indexed graph facts; graph-only provenance cannot become
a validated finding. Static-head fallback supplies bounded literal-import
candidates, not exhaustive dependency or caller coverage.

`impactAnalysis` is model-reported context separate from the finding document.
Caller citations are rechecked against captured head source. Checked indexed
impact without a successful per-file selected-indexer query is downgraded to
partial. Source matching does not prove a caller relationship, exhaustive impact
or the correctness of a diagnosis. Independent candidate/fix verification and
result-cache reuse remain disabled.

## Attempt diagnostics

Each file record has bounded per-attempt diagnostics:

| Field                                     | Meaning                                                                                                                     |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `number`, optional `kind`                 | Attempt index and `initial`, `correction` or `retry`                                                                        |
| `outcome`                                 | Recorded attempt result, not a provider-quality score                                                                       |
| `timeoutMs`                               | Effective configured request timeout including retry increment and remaining-run clamp; `null` before request configuration |
| `elapsedMs`                               | Attempt duration including source loading and local validation                                                              |
| `usage`                                   | Observed model-turn usage; unavailable values remain `null`, not zero                                                       |
| `nativeFinish`                            | Allowlisted native finish reason, when available                                                                            |
| `failure.stage`, `failure.code`           | Responsible boundary and safe reason code                                                                                   |
| `failure.retryable`                       | Retry eligibility within existing limits, not permission to increase them                                                   |
| `failure.httpStatus`                      | Optional provider-supplied numeric status                                                                                   |
| `failure.rejection`, `failure.rejections` | Optional first safe rejection and up to eight safe issues                                                                   |
| `failure.tool`                            | Optional safe tool alias/code without raw arguments or error bodies                                                         |
| `modelRequests`, `maxOutputTokens`        | Optional admitted request count and per-response output-token cap                                                           |
| `failure.budget`                          | Optional refusal-time resource, scope, unit, limit, accounted use, in-flight reservations and requested allowance           |

Chat `length` identifies truncation. `model-timeout` identifies a request timeout;
`model-output-schema` identifies malformed JSON or a schema failure.
`candidate-schema-invalid` identifies malformed candidate fields;
`candidate-rejected` identifies unresolved source validation or mixed rejections.
Generic older failure records cannot establish a more specific cause later.

A rejection's fixed `subcode` identifies a rule. `native-unexpected-field` at
`/choices/0/message` identifies a native Chat rejection without copying an
untrusted field name. `json-syntax` differs from `json-schema`. Schema failures
can include `schemaPath`, `keyword`, instance `path` and a trusted-schema
`missingProperty`. An empty path means the root. Arbitrary map keys become `*`;
unsafe or oversized paths are omitted. Unfiltered validation messages, provider
payloads, and raw errors are not saved.

Corrections continue the same binding-local native history with bounded feedback
and the same controls. Each file gets at most one correction within the existing
attempt/run allowance. Document-shape and file-identity correction can finalize
without offered tools; tool-argument/evidence correction retains only permitted
tools. Unsafe credential-bearing history is rejected, not modified and replayed.
No missing findings, source evidence or review fields are invented. See
[Troubleshooting](../guides/troubleshooting.md#files-are-omitted-or-model-output-is-rejected).

## Warmup diagnostics

Warmup uses version `1`, kind `warmup-diagnostics`, prompt `redline-warmup/v1`, a
run ID and immutable capture identity. It records model claims separately from
actual connection/tool discovery and calls, indexing observations, timing,
unknowns, warnings and safe failure codes. It contains no raw invalid model
output or tool-result bodies.

`ready` permits file reviews to continue within the same run and budget.
It does not prove coverage. Required tool/index failures or invalid model
responses block. `model.failure: "invalid-response"` differs from
`"output-schema"`; older `invalid-output` cannot identify which check failed.
`model.failure: "warmup-tool-calls"` identifies exhaustion of the local startup
tool allowance; warnings record the scope, admitted count and limit. Catalog
preparation can also exhaust this allowance after model warmup has been saved.
That failure appears in the aggregate preparation diagnostics without
overwriting the earlier warmup evidence.

A missing root warmup report after an early failure is not itself proof of a
separate write failure.

## Usage and provenance

Usage aggregates model turns across all stages, including known failed-turn
usage. Unknown counters remain `null`; an unknown summand makes the aggregate
unknown. `unknownModelCalls` counts attempts without known output-token usage.
Cost remains `null`, without invented pricing. Reservations can exceed reported
usage because only known unused output tokens are refunded.

New runs also save numeric `usage.limits` and `usage.pendingOutputTokens`.
`reservedOutputTokens` is accounted output, including settled usage, outstanding
reservations and retained allowances for unreported usage. `pendingOutputTokens`
is only the in-flight portion. A failure's `budget.used` and `budget.reserved`
have those same meanings at the refusal, not at final report time. `scope`
distinguishes a shared `run` limit, a single `response` overrun or a local `file`
tool allowance. File-local tool refusals use `resource: "tool-calls"` and do not
cancel other files' local allowances. Units are `tokens`, `calls`, `bytes` or
`ms`, never money.

New reports omit `maxToolCalls` from `usage.limits` because there is no run-wide
tool-count cap. Local file/warmup tool allowances and other shared limits still
apply. `usage.toolCalls` remains the combined admitted-operation count. Historical
reports can still record the retired global limit, but it is no longer accepted
in configuration. An older report with no `usage.limits` has unknown limits.

These fields are optional for older version-4 aggregates and version-6 file
records. Missing values cannot be reconstructed. Files with no admitted request
are shown as not started only when the recorded request counts establish that;
otherwise the start state is unknown. A response-token failure earlier in the
attempt history remains visible even if the final retry fails for another reason.

`reviews/provenance.json` lists sorted authoritative paths, byte counts and
SHA-256 digests for `capture.json`, `reviews/review.json`, and regular files in
`bundle/` and `source/`, including binary files. The writer rejects symlinks,
special entries and detected input changes under file/byte limits. It writes
this manifest last, after JSON and Markdown succeed. The footer prints the full
SHA-256 of the manifest's exact bytes.

Retain that digest independently through a trusted channel. Calculating a new
digest from untrusted input does not establish provenance or authorization.
Parsing JSON is not source revalidation. There is no replay or publication
command, and the manifest does not grant remote target authority.

Writes are private, bounded and create-only. Required write failures fail
execution without erasing completed artifacts. Cancellation or an early capture
failure can prevent final reports. A partial set is not complete; retain it and
choose a new output directory after addressing the cause.
