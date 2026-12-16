---
name: systematic-debugging
description: Diagnose bugs, failing tests, regressions, flaky behavior, and unexpected results through evidence, root-cause tracing, and single-hypothesis experiments before proposing fixes. Use for debugging in any language, including failures across component or environment boundaries.
metadata:
  author: dragoscirjan
  version: "1.0"
  opencode/slash: "true"
---

# Systematic debugging

Prove the **root cause** with evidence before changing code. A plausible story is a **hypothesis**, not a diagnosis. Keep diagnosis read-only until edits or fixes are authorized, keep the loop short for an obvious local defect, and go deep when uncertainty or component boundaries demand it.

## Phase 1: reproduce and trace

1. Record expected behavior, observed behavior, the exact failing command, and the sanitized error or stack trace.
2. Build the smallest reliable **repro** and note its inputs, preconditions, and frequency. If reproduction fails, gather more evidence instead of guessing.
3. Inspect recent changes to code, dependencies, config, and environment as leads, not proof.
4. Trace the invalid value or state backward to where it first went wrong, comparing what entered, what left, and which config each component actually used.
5. Add minimal, easily removable diagnostics only where evidence is missing. Never disable safeguards or log secrets.

Load only the reference matching the failure:

| Problem                                                       | Reference                                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| Invalid values, deep call chains, or cross-component failures | [Root-cause tracing](references/root-cause-tracing.md)       |
| Timing failures, races, or asynchronous flakiness             | [Asynchronous failures](references/asynchronous-failures.md) |
| A test passes alone but fails after other tests               | [Test pollution](references/test-pollution.md)               |

**Done when:** a bounded repro or evidence set pins down the failing boundary and the next question to test.

## Phase 2: compare against working behavior

Find a working case or last known-good revision. Read the working implementation completely rather than skimming, and list every concrete difference in inputs, ordering, ownership, dependencies, and config. Eliminate differences with evidence; if no working baseline exists, compare against the documented contract.

**Done when:** the evidence supports one specific, falsifiable explanation.

## Phase 3: test one hypothesis

Write a short experiment record:

```text
Hypothesis: X causes the failure because evidence Y.
Prediction: changing or observing Z will produce result R.
Experiment: smallest safe test that isolates Z.
Result: observed facts, including whether the original failure still occurs.
Decision: supported, rejected, or inconclusive; next action.
```

Change one variable at a time, preferring a focused test or observation over a speculative edit. If rejected, revise without stacking unrelated changes; if supported, explain the causal path before fixing.

## Phase 4: prove the fix

1. Write the smallest failing regression test, co-located beside the affected source file whenever the language and project allow it, and confirm it goes **red** for the right reason first. If a deterministic test is infeasible, document why and use the strongest safe check without calling manual observation automated coverage.
2. Apply the smallest fix at the responsible boundary, keeping unrelated refactoring out. Add downstream guards only for a distinct trust boundary or bypass path.
3. Re-run the regression case and broader relevant checks. For flaky bugs, report trial counts and conditions; one green run does not prove flakiness is gone.
4. Remove temporary instrumentation, re-run affected checks, and inspect the full diff. Never weaken tests, swallow errors, or add arbitrary sleeps.

## Three-strike stop

After three failed corrective attempts on the same unresolved bug, stop patching. Summarize what failed and reassess your repro, assumptions, shared state, coupling, and architecture with the owner. Label any emergency rollback as containment, not a fix, and leave the diagnosis open.

## Report

Report the failure and environment, proven cause or remaining uncertainty, fix versus containment, checks run and gaps, and next action.
