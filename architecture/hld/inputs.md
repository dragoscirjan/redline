---
docId: H02
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: pilot
---

# Trust and evidence architecture

Keep analysis replaceable, while one trusted core owns policy, source authority and acceptance. Models and tools propose findings; they cannot grant permissions or make their own claims authoritative.

This pilot describes local-review boundaries at `95b4c2d`. Reusing them across other models and entrypoints is accepted direction, not delivered integration.

## Problem and quality goals

Reviewed content can contain instructions, tools can be incomplete, and model claims can be unsupported. Neither a different model nor a changing checkout should redefine acceptance. The priorities are traceable evidence, consistent rules and honest incomplete coverage.

## Responsibilities and authority

![Logical authority boundaries in local review](/diagrams/trust-evidence.svg)

These are logical responsibilities, not isolated processes. Bare local execution is unsandboxed.

| Responsibility      | Owns                                                            | Does not establish                                              |
| ------------------- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| Trusted startup     | Permitted models, tools, credentials, budgets and destinations  | Authority for instructions found in reviewed content            |
| Revision capture    | Selected revision identity and admitted source/diff evidence    | Complete repository coverage or an OS sandbox                   |
| Model/tool analysis | Candidate findings and supporting context                       | Permission to change controls, or proof that a claim is correct |
| Review acceptance   | Policy/evidence checks, accepted findings, coverage and verdict | Exhaustive inspection or independent defect verification        |
| Result persistence  | Authoritative JSON, provenance and safe artifact writes         | Trust in a later import merely because it parses                |
| Presentation        | Markdown and terminal projections of checked results            | A new verdict, reconstructed findings or permission to publish  |

Graph matches select candidates to inspect; captured source supports citations. Model confidence and schema-valid JSON do not establish acceptance authority.

## Decisions and trade-offs

| Choice                                                          | Reason                                                                   | Consequence                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Snapshot evidence rather than read a moving checkout            | Keep revision and evidence consistent throughout review                  | Storage and revalidation work; capture limits can omit source                                      |
| Central acceptance rather than provider-owned acceptance        | Preserve the same invariants when models or tools change                 | Adapter output can be rejected despite being valid JSON; semantic correctness still needs judgment |
| Canonical JSON rather than provider prose as the result         | Keep rendering and later publication independent of paid reasoning       | Versioned contracts and origin/revision checks are necessary at later trust boundaries             |
| Trusted startup rather than reviewed text controlling execution | Prevent source or tool output from selecting credentials and permissions | Explicit configuration is required; configured local tools still need their own access controls    |

These choices follow the shared-core and source-authority contract in [#234](https://github.com/dragoscirjan/redline/issues/234).

## Failure guarantees and limits

- Missing required source, invalid evidence or unfinished required work prevents a complete clean review. Unrelated context loss can remain nonblocking but visible, as agreed in [#297](https://github.com/dragoscirjan/redline/issues/297).
- Changed-line and exact-evidence checks establish source correspondence, not defect correctness or exhaustive inspection.
- Detected evidence changes invalidate acceptance. Capture is not tamper-proof storage.
- Completed report files can survive presentation failure. Partial artifacts do not prove completion.

## Publication is a separate authority boundary

Today, local review writes validated artifacts and a provenance inventory. Replay and GitHub publication remain unimplemented.

The accepted [#290 design](https://github.com/dragoscirjan/redline/issues/290) requires trusted origin/digest, target/revision authorization and revalidation, without rerunning models. A contributor-supplied digest cannot authorize its own artifact. Replay is not cached-answer reuse.

## Evidence and supporting detail

- Intent: [shared core and artifacts, #234](https://github.com/dragoscirjan/redline/issues/234); [current OpenAI-first milestone, #287](https://github.com/dragoscirjan/redline/issues/287).
- Enforcement: [trusted configuration](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.ts#L419), [finding acceptance](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/report.ts#L520), [final revalidation](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validated-report.ts#L56).
- Mechanics: [snapshot consistency](../lld/capture.md), [evidence validation](../lld/validation.md), [persistence](../lld/artifacts.md). These supporting pages remain first drafts pending the pilot review.
