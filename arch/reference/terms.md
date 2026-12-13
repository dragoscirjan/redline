---
docId: R01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Terms and boundary contracts

Use these terms consistently. Type names are links to implementation, not promises of stable package exports.

| Term              | Meaning and owning contract                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review request    | Selected repository, base, target and output. `ReviewRequest` in [application/review.ts](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/review.ts)                    |
| Capture           | Immutable Git/source export plus identity and disposal. `CapturedRevision` in [revision-source/types.ts](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/revision-source/types.ts) |
| Bundle            | Manifest, patches, admitted source and fingerprints. `ReviewBundle` in [review/bundle.ts](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/bundle.ts)                        |
| Binding           | One selected driver/protocol/provider/endpoint/model/credential combination. [Model types](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/model-runtime/types.ts)                 |
| Driver / protocol | Driver serializes native turns; protocol identifies the native API, such as OpenAI Responses                                                                                                                                 |
| MCP session       | Scoped connection used for discovery and configured calls. [MCP contracts](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/mcp/contracts.ts)                                       |
| Warmup            | Diagnostic conversation with observed tool/index operations, not training                                                                                                                                                    |
| Index             | Provider-owned relationship/search state accessed through configured MCP operations                                                                                                                                          |
| Static context    | Bounded literal-import candidates from captured head source, not a call graph                                                                                                                                                |
| Candidate         | Untrusted model JSON before source validation                                                                                                                                                                                |
| Finding           | Accepted claim with a changed-line trigger and checked supporting evidence                                                                                                                                                   |
| Projection        | In-memory validated presentation token/value, not a model response or replay format                                                                                                                                          |
| Provenance        | Saved-file inventory and hashes, not a signature or publication grant                                                                                                                                                        |

`PullRequestReviewCoverage` and `derivePullRequestVerdict` retain PR-shaped names in shared result contracts. The current implemented entrypoint still reviews local Git. A declaration under RPC, publishers or editors does not activate that path.

For transitions between these contracts, read [O01](../overview.md). For persisted versions, use [R05](./artifacts.md).

## Source and checks

- [`src/review/types.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/types.ts)
- [`src/review/validated-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/validated-report.ts)
