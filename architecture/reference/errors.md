---
docId: R03
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Errors and diagnostic propagation

Diagnostics belong to different layers. Raw provider/tool errors are not authoritative review findings. Safe application diagnostics can replace detailed causes.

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

`McpFailure` originates in connection, discovery, permissions, schema/argument/result, path and transport checks. Ordinary returned `tool-error` is distinct from a thrown transport/validation failure. Optional failures warn; required readiness failures block completion. Failed wire sessions are not retried.

Writer errors become `Review artifact validation or write failed`. Completed earlier files survive, but the CLI reports failure. The outer deadline can return without a projection. See [W03](../walkthroughs/failures.md) for artifact survival and [R04](./statuses.md) for exits.

This is a boundary map, not an invented closed registry of every internal message. The linked error definitions and mapping functions are authoritative.

## Source and checks

- [`src/application/configuration.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.ts)
- [`src/revision-source/process.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/process.ts)
- [`src/mcp/contracts.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/contracts.ts)
- [`src/model-runtime/types.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/types.ts)
- [`src/review/attempt.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/attempt.ts)
- [`src/review/source-evidence.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/source-evidence.ts)
- [`src/application/budget.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/budget.ts)
- [`src/review/writer.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/writer.ts)
