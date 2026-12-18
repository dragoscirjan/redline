---
docId: R03
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-343 based on be83b01; previous issue-333 based on b7ca749"
status: implemented
---

# Errors and diagnostic propagation

Diagnostics belong to different layers. Raw provider/tool errors are not authoritative review findings. Safe application diagnostics can replace detailed causes.

## Recoverable Effect failures

Issue #333 changes the internal failure contracts below. The fixed source links at the end of this page describe the preceding baseline, not these API changes.

- `parseConfiguration`, `configurationPath`, configuration-key lookup and `parseReviewEligibilityPolicy` return Effects. Callers yield them instead of calling a throwing parser inside a generator. Configuration failures keep their safe code, field and range.
- `RunBudget.make` validates limits in the error channel. Budget admission and settlement use synchronous `Result.gen` transactions inside a lazy Effect boundary. This keeps each allowance check and its ledger writes together, with no scheduler yield between them. Invalid usage still poisons later checks. Observed response overruns remain accounted before refusal.
- `compileZodSchema`, `compileSchema` and `compileModelSchema` return Effects. Invalid input schemas fail compilation. Hardcoded artifact schemas are compiled once at module initialization; an invalid hardcoded schema remains a construction defect. Native SDK adapters bridge compilation at their Promise boundary.
- Manifest, Git path and UTF-8 parsing return recoverable errors. Malformed capture input must not escape a generator as an Effect defect. Capture cleanup and the existing safe composition diagnostics still apply.
- Warmup request, plan and observation checks use Effect failures. Invalid observations stay invalid, do not publish partial metadata, and do not become successful readiness claims.
- `readReviewProjection` and the review formatters return Effects. A forged projection, invalid forge scope, unknown file/finding or oversized output fails in the error channel. The writer still writes authoritative JSON before Markdown; a later presentation failure does not erase those files.

This is not a zero-exception runtime. Synchronous model, MCP and review-document validators still have exception contracts. SDK callbacks and Promise transport adapters also retain exceptions at their interfaces. The migration does not convert optional observer failures into fatal review failures.

Regression tests inspect `Effect.result` to distinguish recoverable failures from defects. Existing CLI, formatter, capture and loopback tests also check the unchanged observable behavior.

## Startup and capture

| Origin / identifier        | Trigger                                                          | Propagation and recovery                                                                    |
| -------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `MissingConfigurationFile` | Selected external file absent                                    | CLI preflight, exit 2; no review                                                            |
| `ConfigurationFailure`     | Invalid field/path/capability or unavailable selected credential | Safe code/field/range in preflight; exit 2; fix configuration                               |
| `LocalOperationError`      | Unsupported/inconsistent Git input or unsafe capture path        | Composition reports `Git capture failed`; capture removes owned output; no model review     |
| Bundle/policy loading      | Identity, admission or prompt-read failure                       | Safe `Invalid capture bundle` / `Review policy unavailable`; no final projection guaranteed |

## Attempt diagnostics

`attemptDiagnostic` converts errors to stage/code/retryability metadata. The engine, not the SDK, decides recovery.

| Origin / persisted code                                                 | Trigger                                                            | What continues                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `ModelFailure` → `model-transport`, `model-timeout`, `model-incomplete` | Transport/deadline/truncated native output                         | Retryable within attempts and run budget; no larger output allowance                                                       |
| `model-provider`                                                        | Provider HTTP rejection                                            | Only 408/409/429/5xx are classified retryable; other statuses stop that file                                               |
| `model-output-schema`, `model-invalid-response`                         | Rejected candidate/native response                                 | Classified retryable; engine may require a safe checkpoint for correction                                                  |
| `model-credential-exposure`                                             | Selected credential in request/response                            | Request-side exposure does not authorize retry; response-origin conditions can permit recovery                             |
| `ConversationFailure` → `conversation-tool`                             | Tool dispatch failure                                              | Correctable captured arguments can receive one correction; missing/unsafe source or failed connections do not become clean |
| `SourceEvidenceFailure`                                                 | Invalid revision/span or mismatched evidence                       | Citation rejection; impact failures use `impact-caller-<code>`; no guessed evidence                                        |
| `candidate-trigger-invalid`, `candidate-conflict`                       | Finding violates trigger rules or conflicts with another candidate | Safe rejection retained; file coverage remains incomplete unless corrected                                                 |
| `document-invalid`, field-specific `document-*`                         | Invalid file envelope                                              | Targeted correction when allowed; otherwise omission                                                                       |
| `capture-changed`                                                       | Fingerprint/diff/source mismatch                                   | Non-retryable omission; do not reuse findings from changed authority                                                       |

Evidence mismatch codes include `evidence-multiline`, `evidence-whitespace`, `evidence-line-number` and `evidence-mismatch`. They distinguish invalid citation formatting from a validated claim.

## Budgets, tools and finalization

`BudgetFailure` codes identify `model-calls`, `tool-calls`, `output-tokens`, `request-bytes`, `response-bytes`, `conversation-bytes`, `deadline` or `cancelled`. Invalid ledger inputs use `invalid-limits`, `invalid-usage` or `invalid-reservation`. Persisted attempt codes add `budget-`; they are not retryable.

Tool-count refusals use `scope: file` or `scope: warmup` in `BudgetFailure.diagnostic`. File attempt artifacts persist the scoped numeric diagnostic; local file exhaustion does not cancel the shared run or reset on retry. CLI/Markdown directs users to `review.maxToolCallsPerFile` or `warmup.maxToolCalls`. Historical reports can still contain a retired run-scoped tool refusal, but it no longer originates in `RunBudget` and its explanation does not recommend the removed setting.

A warmup-local refusal during discovery or conversation produces `model.failure: warmup-tool-calls`, a blocked gate and scoped count/limit warnings. Required startup blocks file work with the existing `failed` execution status. Later review-catalog refusal retains a safe warmup-scoped aggregate preparation reason; the earlier create-only warmup report is not rewritten. Existing global discovery failures keep their original failure propagation.

`McpFailure` originates in connection, discovery, permissions, schema/argument/result, path and transport checks. Ordinary returned `tool-error` is distinct from a thrown transport/validation failure. Optional failures warn; required readiness failures block completion. Failed wire sessions are not retried.

Writer errors become `Review artifact validation or write failed`. Completed earlier files survive, but the CLI reports failure. The outer deadline can return without a projection. See [W03](../walkthroughs/failures.md) for artifact survival and [R04](./statuses.md) for exits.

This is a boundary map, not an invented closed registry of every internal message. The linked error definitions and mapping functions are authoritative.

## Source and checks

Issue #348 removes global tool-count enforcement from `RunBudget`. Related issue-343 paths remain `src/application/budget.ts`, `warmup.ts`, `composition.ts`, `src/review/attempt.ts`, `document.ts` and `src/reporter/diagnostics.ts`. Public warmup/application and formatter tests verify scoped failures, artifact survival and missing-global-cap presentation. The fixed links below identify the previous verified baseline.

- [`src/application/configuration.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.ts)
- [`src/revision-source/process.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/process.ts)
- [`src/mcp/contracts.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/contracts.ts)
- [`src/model-runtime/types.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/types.ts)
- [`src/review/attempt.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/attempt.ts)
- [`src/review/source-evidence.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/source-evidence.ts)
- [`src/application/budget.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/budget.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
