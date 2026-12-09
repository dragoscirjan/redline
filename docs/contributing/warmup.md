---
search: false
---

# Run model-driven warmup diagnostics

Implemented module and retained evidence.

`WarmupService.run()` executes one bounded conversation and writes `warmup.json` in the capture's review directory. It separates model claims from discovered tools and observed calls. The result is a diagnostic report, not a validated review.

This module implements #259. The [local review command](../get-started/first-review.md) now consumes its gate through shared application composition and writes a run-root copy of completed diagnostics. Publication remains unavailable.

## Prepare trusted inputs

Use the approved contributor checkout and installed dependencies. Import `WarmupService` and its request/context types from `src/application/warmup.ts`. These are internal module APIs, not stable package exports or new CLI flags.

Warmup can make paid model requests and invoke configured MCP tools. Local tools are unsandboxed. Configure source disclosure, credentials and permissions before execution. Synthetic tests below need no external services or real credentials.

The caller supplies:

- An immutable `CapturedRevision` with `contextSnapshot` repository/base/head identity and an absolute source directory. Its existing review directory must be outside captured source and the original repository. Symlinked output directories are rejected.
- One explicit resolved model binding, native driver and `ConversationRunner`. No ambient credentials, binding fallback or reasoning downgrade occurs. Optional `outputMode` selects `portable-json` or declared Chat `json-object` output; omission retains portable behavior for direct module callers. The local profile validates the selection for both warmup and review bindings before execution.
- The caller's `RunBudget`, `ToolDispatcher`, MCP client and already-connected sessions. Keep that scope alive for downstream review work. Warmup neither creates connections nor closes caller-owned sessions.
- Explicit conversation controls, including reasoning, token limits and model request/response limits. Legacy tool-timeout inputs no longer impose tool-specific limits.
- `components`, with optional entries for `cgc`, `gitnexus`, `sequential-thinking` and `context-mode`. Each entry is a trusted probe operation or `null`. Omitted entries remain `not-configured` and produce warnings.
- `indexing`, either `{ mode: "disabled" }` or a selected `cgc`/`gitnexus` provider, `required` boolean, and `probe`, `indexOrReuse` and `query` operations.
- `context.secrets`, containing every selected tool credential value. The selected model credential is included automatically. Publication credentials must never enter this context. If redaction would change the exact capture identity, warmup rejects it before discovery or model calls with a fixed, non-secret error.

Every operation contains `call` and `resultSchema`. `call` is an explicit MCP connection/tool/arguments tuple. `resultSchema` is a bounded schema in the [MCP module's supported subset](./mcp.md). Unknown settings and non-MCP operations are rejected.

The model sees zero-argument diagnostic operations. Redline dispatches their preconfigured arguments rather than accepting model-selected paths or commands. The model cannot select another indexer. Probe calls for an unselected optional indexer do not authorize indexing with it. Disabled indexing exposes no indexing operations.

## Supply verifiable tool results

Each successful probe must return `structuredContent` that passes its trusted result schema. A catalog entry alone does not count as a successful probe.

Index preparation and query results must also identify the exact capture. For example, a synthetic query can return:

```json
{
  "repository": "synthetic-repository",
  "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "sourceDirectory": "/trusted/capture/source",
  "action": "query",
  "matches": ["example.ts"],
  "persistence": "unknown",
  "databasePath": null
}
```

Use the actual capture values, not the illustrative identity above. Preparation reports `action: "index"` or `"reuse"`. Query reports `action: "query"` and a non-empty array of file paths. Redline resolves the first supporting file through the bounded captured-source reader. Missing files, path escapes, stale heads and mismatched source identities cannot establish readiness. Configure the query arguments and result schema to test relevant repository content, not an arbitrary health endpoint.

`persistence` can be `shared`, `session-only` or `unknown`. A missing value stays unknown. A missing database path stays `null`. Only fully validated operations update metadata. A query that omits a field preserves the earlier validated value; a failed or interrupted query publishes neither new metadata nor successful readiness. These are tool-reported observations, not filesystem inspections or proof that another process can reuse a database. Warmup does not open a reported database path.

This is an explicit structured-result contract. Redline does not auto-detect provider executables, install tools, translate arbitrary provider output or restore the historical host-indexing process. Configured MCP operations must meet this contract; incompatible outputs fail closed. Live cgc/GitNexus compatibility has not been established by the synthetic tests.

## Interpret the gate

The owner-approved successor to the temporary local warmup-only stop is a service-level `ready`/`blocked` handoff:

| Outcome                                                                                                 | Gate                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Valid model diagnostics, optional missing/failed probes or optional indexing failure                    | `ready`, with warnings                                                                                           |
| Required indexing without successful probe, index/reuse and captured-source-backed query, in that order | `blocked`                                                                                                        |
| Required MCP capability failure                                                                         | `blocked`                                                                                                        |
| Invalid model JSON/schema or failed conversation                                                        | `blocked`                                                                                                        |
| Invalid optional tool observation                                                                       | A sanitized tool-error lets the model finish diagnostics; the observation remains invalid and produces a warning |
| Cancellation, absolute deadline exhaustion or artifact write failure                                    | The effect fails; no successful handoff                                                                          |
| Other exhausted call/token/byte allowances                                                              | No ready handoff; bounded failed diagnostics may still be persisted                                              |

`ready` permits the shared application coordinator to continue into the local review within the same capture and live session scope. It does not mean all optional components work, prove cross-process index reuse or establish review coverage. After closing sessions or changing capture identity, warm up again. The local review CLI consumes this gate; this module's diagnostic API remains distinct from the review command.

Warmup discovers connections referenced by configured operations and all required connections. Unused optional sessions consume no discovery calls. Discovery, model turns, tool calls and the supporting captured-source read share the supplied allowance. One absolute run deadline also covers validation and persistence. The CLI adds no separate MCP resource caps; schema, permissions, cancellation and configured run-wide limits remain enforced. There is no second model/tool loop or hidden retry policy.

## Read and display the report

`warmup.json` has version `1`, kind `warmup-diagnostics`, prompt ID `redline-warmup/v1`, a run ID and immutable capture identity. It contains model claims/status and safe failure codes, component discovery, actual connection/tool names, observed outcomes/timing, selected indexing results, explicit unknowns and warnings. It does not contain raw invalid output, raw errors or tool-result bodies.

For an invalid model response, `model.failure` now distinguishes `invalid-response`, a rejected provider envelope or native message shape, from `output-schema`, malformed JSON or content that fails the requested schema. The CLI reports `Warmup model response rejected: <code>.` A failed request instead reports `Warmup model request failed: <code>.` Neither is automatically a missing-MCP failure. Required tool/index failures remain separate and still block the gate. Older artifacts containing `invalid-output` cannot identify which of those response checks failed; do not infer a provider-specific cause from that code alone.

Inspect the saved diagnostic before retrying. Preserve the failed run and use a new output directory. Changing a model, endpoint, reasoning control or budget is a separate operator decision; this diagnostic change does not retry, repair invalid JSON, turn reasoning off or claim a clean review.

The core validates and redacts the report before persistence. It writes a private, bounded artifact atomically and refuses to replace an existing `warmup.json`. Use a new capture directory for another run. Persistence failure must not become a successful handoff.

`readWarmupReport(capture)` in `src/review/warmup-artifact.ts` checks the bounded file, schema, gate consistency and expected capture identity. It rejects symlinked files. Warmup diagnostics are not authoritative finding JSON and must not enter publication.

For an already prepared trusted `request` and `context`, a composition excerpt is:

```ts
import { Effect } from "effect";
import { WarmupService } from "./src/application/warmup.ts";
import { formatWarmupReport, withWarmupProgress } from "./src/reporter/cli/warmup.ts";

const report = await Effect.runPromise(
  Effect.scoped(
    withWarmupProgress(new WarmupService().run(request, context), {
      isTTY: Boolean(process.stderr.isTTY),
      write: (text) => {
        process.stderr.write(text);
      },
    }),
  ),
);
process.stdout.write(formatWarmupReport(report, { color: false }));
```

This excerpt does not construct credentials, connections or configuration. Its scope ends after warmup. The shared application coordinator keeps the same scope around warmup and its dependent local review work.

Pass only a core-returned or core-loaded report to the formatter. It validates the projection and strips terminal control characters from untrusted text. Set color explicitly. Interactive progress uses a spinner; redirected output uses plain lifecycle lines. Success, failure and cancellation clear the spinner and stop its timer. Progress never prints raw failure details.

## Verify without live services

From the approved checkout root:

```sh
mise exec -- pnpm exec vitest run src/application/warmup.integration.test.ts src/application/warmup-witness.integration.test.ts src/review/warmup-artifact.test.ts src/review/warmup-artifact.integration.test.ts src/reporter/cli/warmup.test.ts package.integration.test.ts
```

The tests use real native OpenAI SDK calls against owned loopback fixtures, synthetic MCP servers, temporary captured source and real filesystem artifacts. They cover model claims without calls, all four probes, selected index/reuse/query evidence, disabled/required outcomes, invalid observations, redaction, shared budgets, cancellation, report identity and output bounds. Discovery-deadline, witness-timeout and progress tests use a controlled clock. Filesystem-boundary doubles cover short reads and interrupted witnesses; real-filesystem tests separately cover output containment and artifact persistence. Offline-installed Node/Bun checks exercise warmup, persistence and formatting.

These checks do not prove live-provider behavior, review quality, CLI composition, Docker isolation or publication. Live/paid tests and deployment retain separate approval gates.
