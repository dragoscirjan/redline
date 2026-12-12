---
docId: L05
verified: "e26781a1a31ca28a94f014f2df3b4ec2897b567e"
status: implemented
---

# Warmup, indexing and the gate

Owner: [H03 tools and context](../hld/context.md).

Provider-identity changes describe the unreleased #317 working tree on baseline
`e26781a1a31ca28a94f014f2df3b4ec2897b567e`, not behavior already in that commit.
The pinned source links below record the earlier baseline.

Warmup is a diagnostic model/tool conversation, not training or a review. `WarmupService.run` snapshots trusted inputs, checks the shared budget and binds observations to the capture identity.

![Selected indexing observations during warmup](/diagrams/warmup.svg)

The sequence shows selected indexing, not the disabled path. Diagnostic component probes may also be offered.

## Observations

Warmup discovers relevant/required catalogs. `snapshotWarmupRequest` accepts
configured provider and diagnostic labels using the bounded MCP name grammar,
1 to 128 ASCII letters, digits, `_`, `.` or `-`. Names do not select adapters.
`cgc`, `gitnexus`, `sequential-thinking` and `context-mode` remain default report
keys for compatibility, alongside configured labels. None makes a tool mandatory.

`prepareWarmupTools` offers zero-argument aliases for configured probes and
selected index operations. The trusted configuration supplies underlying calls,
arguments and result schemas. Probe aliases preserve the legacy `probe_` prefix.
Labels up to 58 characters replace `.` and `-` with `_`; longer labels use the
first 58 hexadecimal characters of SHA-256 of the original label. Request
validation rejects alias collisions, including collisions with retained default
keys. This encoding fits the native model tool-name limit without restricting
the public label grammar.

`WarmupService.run` constructs a closed claims schema for the union of default
and configured component keys. Model claims remain diagnostics, not readiness
proof. Saved claims/report parsing admits valid additional labels without
migrating old version-1 reports.

Each operation runs at most once. Prepare requires successful probe; query requires successful prepare. Results must match their configured schema. Prepare/query also verify repository, head and captured-source directory. A successful query must name captured evidence; Redline reads the first matched file as a witness before accepting readiness.

Preparation records whether the provider indexed or reused state. Persistence/database-path metadata is observed, not a promise that Redline owns a database.

## Gate and persistence

`warmupGate` blocks when model diagnostics are invalid/failed, required MCP capability fails, or required selected indexing is not ready. Optional failed component probes and optional indexing failures warn.

`WarmupService.run` preserves individual component warnings when they fit the
32-entry report bound alongside security and indexing warnings. Otherwise it
emits one component summary with counts by status, without copying label text.
All individual observations remain in `components`. Security warnings and the
optional indexing warning are retained, not truncated. Security warnings alone
can still exceed the report bound; component aggregation does not change that
pre-existing limit.

Composition additionally checks required connections and MCP readiness before review. A failed gate yields omitted file records, not a clean result. The report is validated/redacted and written to `bundle/warmup.json`; finalization can add the run-root copy.

Indexing disabled means no index operations. No-MCP captured-source reviews
remain valid. Selected MCP indexing does not activate the unimplemented
`CodeContextProvider` methods. No provider registry, installer or response
translator is involved.

## Native compatibility and reuse limits

The [user MCP guide](https://github.com/dragoscirjan/redline/blob/main/docs/guides/mcp.md#optional-code-indexing)
records pinned candidate capabilities, prerequisites and source-checked stdio
connection fragments. No candidate was executed or shown to satisfy Redline's native
structured-result contract in #317.

- [CGC at e1ec419](https://github.com/CodeGraphContext/CodeGraphContext/blob/e1ec4192b3edcc37d22178f601dd4c522e3d39c8/docs/docs/reference/mcp.md) accepts indexing work asynchronously. `check_job_status` must report completion before queries. Job IDs and summaries are not immutable-capture attestations; jobs are in-memory, not durable across restarts.
- [GitNexus at c98329f](https://github.com/abhigyanpatwari/GitNexus/blob/c98329f5f64736a10d3ce4dd7d946b4203c9a73c/docs/mcp-reference.md) explicitly skips freshness checks in `list_repos`. Its repository context resource checks the checkout. Neither observation proves a match to Redline's immutable capture. The [CLI](https://github.com/abhigyanpatwari/GitNexus/blob/c98329f5f64736a10d3ce4dd7d946b4203c9a73c/gitnexus/src/cli/mcp.ts) selects HTTP or default stdio.
- [TokenWise's nested FastCode server at 250869e](https://github.com/HKUDS/TokenWise/blob/250869e4dbf6794ea3b4290b2f529e700f6f758a/FastCode/mcp_server.py) uses `_ensure_repos_ready` and `index_repository(force=False)` for preparation/reuse. `list_indexed_repos` returns a text listing. Exact captured revision attestation is unverified. Its legacy SSE transport is not supported by Redline; stdio is a candidate only. The separate [TokenWise CLI MCP](https://github.com/HKUDS/TokenWise/blob/250869e4dbf6794ea3b4290b2f529e700f6f758a/packages/cli/src/mcp.ts) exposes `tokenwise_recall`, which retrieves prior tool results rather than indexing code.

A configured result schema validates structured content; it cannot manufacture
missing `repository`, `head`, `sourceDirectory`, action or query evidence. Keep
indexing disabled when that contract is unavailable. An optional failed index
warns; a required failed index blocks. Graph relationships select candidates,
not authoritative finding spans. The first-match captured-file witness is not
proof of freshness or completeness of the entire index.

Next: [prompt context](../reference/prompts.md), [file conversations](./conversation.md) and [warmup failure](../walkthroughs/failures.md).

## Source and checks

Current #317 source areas are `src/application/warmup.ts`,
`src/application/warmup-tools.ts` and `src/review/warmup-report.ts`.
`configuration.test.ts`, `warmup.integration.test.ts`,
`local-review.integration.test.ts` and `warmup-report.test.ts` cover generic
labels, legacy parsing, alias bounds/collisions, optional/required failure,
capture identity mismatches, bounded component-warning aggregation and reviews
with no MCP. Fixtures use deterministic
loopback MCP/model servers, not installed or live indexing providers.
The witness/cancellation test below remains applicable without changes.

- [`src/application/warmup.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup.ts)
- [`src/application/warmup-tools.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup-tools.ts)
- [`src/review/warmup-report.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/warmup-report.ts)
- [`src/application/warmup-witness.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup-witness.integration.test.ts)
