---
docId: R04
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Outcomes, coverage, verdict and exits

A run can complete and contain findings. No-findings output can still be incomplete.

## Distinct result layers

| Layer          | Values / decision                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Warmup model   | `valid`, `invalid`, `failed` diagnostics                                                                                                 |
| Warmup gate    | `ready` or `blocked`; required observations determine admission                                                                          |
| File outcome   | `clean`, `findings`, `omitted`                                                                                                           |
| File impact    | `checked`, `partial`, `not-applicable`; query observation is separate                                                                    |
| Engine run     | `completed` if no eligible file omitted, no required capture-source gap and no block; otherwise `failed` when blocked, else `incomplete` |
| Application    | Can override with `failed` / `deadline-exhausted`; result contract also permits `cancelled`                                              |
| Coverage facet | `completed`, `incomplete`, `unavailable`, `not-applicable`, each with required flag/reason                                               |

Capture exclusions are not omitted reviews. Unrelated source omissions can limit context without preventing completion. Required changed-file source omissions prevent completion.

Static-head context remains incomplete dependency coverage. Warmup index readiness or a successful per-file query does not create an independently validated graph traversal inventory. Independent verification/fix verification and publication remain disabled/not applicable.

## Verdict precedence

`derivePullRequestVerdict` deterministically chooses:

1. `blocked` for unresolved defect findings.
2. `human-decision-required` for other unresolved classifications.
3. `inconclusive` for incomplete required coverage or remaining invalid candidates.
4. `mergeable-after-verified-fixes` when all findings/fixes are independently verified.
5. `mergeable` when no findings remain and required coverage completed.

The verified-fixes branch exists in the contract; the local runtime does not activate independent verification. A verdict never grants merge authority.

## Process exit

| Exit | CLI observation                                                                             |
| ---- | ------------------------------------------------------------------------------------------- |
| 0    | Completed review, even with findings; successful help/status                                |
| 1    | Other review statuses, including failed/incomplete/deadline-exhausted; runtime failure      |
| 2    | Invalid command/options or preflight configuration; unavailable RPC; launcher prerequisites |
| 130  | Review cancellation, including the CLI abort path                                           |

The CLI installs both SIGINT and SIGTERM handlers for review. Launcher re-execution can separately propagate a child's exit or signal-derived code.

Use [errors](./errors.md) for causes and [artifact contracts](./artifacts.md) to identify saved status fields.

## Source and checks

- [`src/review/coverage.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/coverage.ts)
- [`src/review/engine.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/engine.ts)
- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/cli/main.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/main.ts)
- [`bin/runtime.mjs`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/bin/runtime.mjs)
- [`src/cli/review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/review.integration.test.ts)
