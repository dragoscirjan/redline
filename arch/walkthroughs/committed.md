---
docId: W01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
updatedFor: "issue-311 based on b1b4469"
status: implemented
---

# One committed review

This is a synthetic, unexecuted trace. Assume a local repository with base commit A and head B, where `retry.ts` changes. Trusted external configuration selects one supported model. The output path is new, absolute and outside the reviewed repository.

No live model or tool execution is authorized by this example.

## Follow the values

| Step | Caller and callee                                | Input becomes                                                       |
| ---- | ------------------------------------------------ | ------------------------------------------------------------------- |
| 1    | Launcher → `main` → `reviewRequest`              | Explicit repository/base/head/output request                        |
| 2    | `loadConfiguration` → `createLocalReviewLayer`   | One model configuration, selected credentials, tools and one budget |
| 3    | Application → `GitRevisionSource.capture`        | A/B resolve to immutable object IDs; source and bundle are written  |
| 4    | `loadReviewBundle` / `loadReviewPolicy`          | File `000001`, source fingerprints and v14 policy                   |
| 5    | Application → MCP / `WarmupService.run`          | Diagnostic observations; ready or blocked gate                      |
| 6    | `staticHeadContext` / `reviewTools`              | Related import candidates and offered tool routes                   |
| 7    | Engine → `attempt` → `buildReviewPrompt`         | Policy plus untrusted diff/source/context messages                  |
| 8    | Conversation → OpenAI driver → tool dispatcher   | Native requests/results until candidate JSON arrives                |
| 9    | Engine → evidence validators                     | Accepted findings or rejected/omitted coverage                      |
| 10   | Writer → final validator → formatters/provenance | JSON, Markdown, digest and validated projection                     |
| 11   | CLI formatter                                    | Terminal summary and execution exit code                            |

## A finding is not execution failure

Suppose the model reports a defect at a changed line and supplies exact captured evidence. If validation accepts it and all required file work completes, the run is `completed` and exits 0. The verdict can still be `blocked` because the defect is unresolved.

If evidence differs by indentation, the candidate is rejected. A safe correction may succeed within the same allowances; otherwise the file remains omitted and the run incomplete.

Start at [O01](../overview.md) for the component diagram. Use [L05](../lld/warmup.md), [L06](../lld/conversation.md), [L08](../lld/validation.md) and [L09](../lld/artifacts.md) for each detailed handoff.

## Source and checks

The single-model changes in issue #311 are based on `b1b4469`. The fixed source links below identify the preceding baseline.

- [`src/cli/main.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/main.ts)
- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/review/engine.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/engine.ts)
- [`src/cli/review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/review.integration.test.ts)
