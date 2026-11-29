# Runtime design and the Pi Durable experiment

Use this record to compare runtime approaches and run the inactive Pi Durable experiment from [#277](https://github.com/dragoscirjan/redline/issues/277). It extends the comparison from [#241, N01](https://github.com/dragoscirjan/redline/issues/241). It does not select a replacement production runtime or complete the broader model-driver contracts.

::: warning Production design unchanged
The current policy requires direct model SDKs and MCP, with Effect managing bounded execution. The owner approved Pi Durable as a development-only experiment before #255. Production activation, multiple shipped runtime modes, and changes to review policy remain outside this approval.
:::

The owner has since accepted the [scoped MCP contract](./mcp.md) for #242, including its dependency installation. That acceptance does not complete N01 or select the broader model runtime discussed here.

## What is already decided

All entrypoints must share immutable capture, source-backed finding validation, redaction, authoritative versioned JSON, and separately authorized publication. Local CLI, Docker, and stdio RPC must not implement different review rules.

The [current implementation](./architecture.md#working-behavior) has working Git capture and help/status commands. Model/tool conversations, review validation, RPC, and publication remain unfinished. Neither approach below has delivered those features.

The existing policy requires two real SDK families concurrently in one validated review. Supporting two models or endpoints does not satisfy that requirement. The selected runtime must preserve owner-selected reasoning, binding-local credentials and continuation state, profile-specific tool permissions, and one bounded run budget.

## What Pi Durable adds

[`@earendil-works/pi-durable`](https://github.com/earendil-works/pi/tree/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/durable) is a durable agent harness. It commits conversations, model turns, tool calls, and application state to storage. Reopening that storage after a process crash lets the harness continue from committed state.

This is more than restoring a transcript. It tracks unfinished work as well as conversation history. However, it does not restore an arbitrary external process or make external effects exactly once.

- An interrupted model request can be retried. The provider may already have processed or billed the original request.
- Replay-safe tools can run again after a crash. An external effect still needs its own idempotency protection.
- Tools that are not replay-safe can produce an interrupted result instead of silently repeating their work. Their partial external effects still need reconciliation.
- Persistent storage has its own limits. The documented storage contract permits one writer and has no cross-process locking. SQLite process-crash recovery is not a guarantee against losing the newest commit on power or host failure.

Pi Durable uses `@earendil-works/pi-ai` for model integration. It is not a drop-in replacement for the `openai` SDK. It also takes responsibility for durable tasks and the model/tool conversation, which overlaps the planned Redline/Effect responsibilities.

The inspected source declares Pi Durable `1.7.0`, Node `>=22.19.0`, and an MIT license. Its dependencies include Chord, pi-ai, pi-codemode, pi-schema, pi-telemetry, Photon, and diff. The pi-ai manifest in that source declares OpenAI, Anthropic, Google GenAI, and other provider dependencies. These source observations are not a completed transitive license, security, or image-size assessment. Experiment #277 pins the published `@earendil-works/pi-durable@1.7.0`, `@earendil-works/chord@1.7.0`, and `@earendil-works/pi-ai@1.7.0` as development dependencies. Chord supplies the explicit task context; pi-ai supplies an empty model registry. The experiment imports their public APIs directly rather than relying on transitive package hoisting. `pnpm-lock.yaml` records the transitive versions.

The package marks its API experimental and subject to change without notice. Its portable storage interfaces mention Bun support with a supplied adapter. That is not evidence that Redline's installed Bun path, MCP processes, or Docker image work with it.

## Alternatives to compare

| Decision area | Direct SDKs plus Effect, current policy | Pi Durable, candidate alternative |
| --- | --- | --- |
| Conversation ownership | Redline owns one bounded model/tool conversation. Effect owns lifecycle, deadlines, cancellation, concurrency, and retry policy. | Pi Durable owns the durable conversation and tasks. A proposal must assign any remaining Effect responsibilities without a second agent loop or competing retry policy. |
| Model integration | Select native SDK drivers behind the provider-neutral boundary. Exact SDK allocation and pins still need acceptance. | Use pi-ai's model integration. Verify native API controls, reasoning, continuation state, credential selection, usage, and failures rather than assume parity. |
| Crash recovery | Cross-process continuation is not yet an accepted requirement. A fresh invocation must not treat partial output as a completed review. | Storage-backed continuation is a principal capability. Redline still needs restart authorization, persisted budgets, and external-effect reconciliation. |
| Tool access | One selected MCP client and explicit captured-source tools under trusted profiles. | Connect only approved tools through a bounded integration. Harness features do not authorize shell access, codemode execution, installers, or additional MCP permissions. |
| Storage | Keep capture artifacts, validated results, index state, caches, and telemetry separate. | Define where durable conversation/task state belongs, what it may contain, how it is redacted, and who owns its locking, migration, retention, and limits. |
| Finding validity | Redline validates candidates against captured bytes and authoritative changed lines. | The same Redline checks remain mandatory. A committed conversation or terminal model response is not a validated finding. |
| Publication | A separate service consumes an authorized validated artifact without rerunning models. | Keep publication outside model/tool execution and durable conversation state. Restarting a review must not repeat publication or expose its credentials. |
| Compatibility evidence | Native-protocol fixtures and concurrent mixed-SDK execution must establish compatibility. | Provider dependencies suggest possible SDK families but do not prove the required mixed-SDK review, native semantics, or Node/Bun/package compatibility. |
| Policy status | Required by `AGENTS.md` and `CONTRIBUTING.md`; implementation is unfinished. | An inactive development experiment is approved. Production adoption conflicts with the current prohibition on a new production harness and still requires exact-path/diff approval for affected instruction changes. |

The owner has deferred runtime selection and wants to compare implementations later. This change keeps Pi Durable hidden in development code. It does not ship both architectures, introduce a runtime selector, or change #255's direct model-driver boundary.

## Run the inactive recovery experiment

The experiment lives in `experiments/pi-durable/`. Its `openExperiment()` function is the start/resume boundary under test. There is no CLI command or production import.

::: warning Unsandboxed host execution
The tests run Node subprocesses and access temporary files and loopback networking on the host. Use only the synthetic fixtures. Do not connect this probe to reviewed code, real tools, or credentials.
:::

Use the approved [contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development) first. From the repository root, run:

```bash
mise exec -- pnpm exec vitest run experiments/pi-durable/recovery.integration.test.ts --coverage.enabled=false
```

A successful run reports the passing recovery tests. The tests create private temporary directories and loopback HTTP servers, start owned Node subprocesses, kill them with `SIGKILL`, and reopen the same SQLite store only after the old process exits. They remove their own fixtures afterward. No model credentials, paid calls, repository source, or forge access are needed.

### Responsibilities and persisted state

| Component | Experiment responsibility |
| --- | --- |
| Redline experiment | Admit one synthetic probe, validate its identity and limits before scheduling, reserve attempts before requests, and interpret terminal outcomes. |
| Pi Durable | Own the probe's task scheduling, checkpoint commits, persisted restart count, abort handling, and SQLite recovery. |
| Effect | Remain unchanged in the production design. It does not run a second scheduler or conversation around this probe. |
| Loopback fixture | Stand in for an external tool. Observe request keys and interruptions without receiving source or credentials. This is not the production MCP integration. |

The version-1 task input stores synthetic capture, configuration, and policy identifiers, one loopback endpoint, a replay declaration, the original deadline, and an attempt limit. Checkpoints store the phase, attempts reserved, and completed-step count. They contain no model transcript, response body, raw error, selected credentials, or publication state. The identifiers demonstrate identity checking only. They do not establish immutable Git capture or validate source evidence.

The probe has two fixed steps. A `ready` checkpoint reserves an attempt before entering `calling`. A successful request commits the completed step before the next one starts. After process death, an interrupted safe call returns to `ready` and reserves another attempt. It uses the same idempotency key for that step. An unsafe interrupted call ends as `interrupted` without another request. Unknown replay declarations fail admission. A stable key permits external deduplication but does not make execution or billing exactly once.

Outcomes distinguish `completed`, `expired`, `exhausted`, `interrupted`, `cancelled`, and `failed`. A completed probe is not a completed review, validated finding, authoritative JSON artifact, or publication authorization.

### Limits and isolation

- Admission permits one task, two fixed tool steps, one to four total attempts, and a deadline within the next minute. Restart does not replace the saved authorization or reset these counters. Identity or incompatible task-schema changes fail before scheduling.
- Requests can reach only `http://127.0.0.1:<port>/probe`, without credentials, query parameters, or redirects. They discard response bodies. The original deadline and task cancellation abort in-flight requests. Network failures end as `failed`; only an interrupted replay-safe call can retry within its remaining budget.
- Storage uses a private caller-owned directory and fixed SQLite filenames. The experiment rejects symlinked directories, symlinked or hardlinked storage files, and stores larger than 4 MiB. It checks the combined SQLite, WAL, shared-memory, and journal size before opening and before exposing a result. This is not an operating-system disk quota.
- The caller must guarantee one writer per directory. The tests enforce this by joining the killed process before reopening. There is no cross-process lease, automatic stale-lock recovery, schema migration, retention service, or production storage management.
- The model registry has no providers or credential store on disk. The experiment supplies no telemetry adapter, execution environment, shell tools, model requests, or MCP connections.
- Experiment sources remain outside `src/`, the TypeScript distribution build, the npm file allowlist, and the Docker source-context allowlist. Type checking and Vitest include them. Installed-package tests verify that the experiment and its development-only libraries do not ship as runtime dependencies. The existing Docker builder installs development dependencies and prunes them for its final stage; image contents and behavior still need separately approved Docker checks.

The dependency install retains the pnpm release-age, override, and ignored-installer policy. It does not approve optional dependency build scripts or package-provided tools.

### What this proves and what remains open

The integration tests cover committed-work reuse, a real process crash, safe and unsafe replay, original attempt/deadline retention, active request cancellation, persisted cancellation, identity mismatches, pre-persistence authorization rejection, and storage admission bounds.

They do not exercise Pi Durable generation, built-in model/tool conversations, live provider behavior, Redline MCP dispatch, native API controls, mixed SDK families, Bun durability, Docker execution, RPC reconnects, real capture validation, redaction of arbitrary model output, storage migration, or review quality. No production readiness or performance ranking follows from this probe.

Later comparisons should use the same accepted review fixtures and budgets. Measure review quality and evidence validity, elapsed time, token/cost accounting, peak memory and storage, recovery losses, duplicate attempts, cancellation/cleanup, and installed dependency/image impact. Agree thresholds and a bounded implementation scope before adding another experiment or selecting a runtime.

## Evidence required before choosing Pi Durable

The inactive #277 experiment has bounded owner approval for its development dependencies and synthetic loopback tests. The production conformance scenarios below remain broader requirements, not claims established by that experiment. Other installations, implementations, or live tests still need their applicable approvals.

| Conformance scenario | Required result, not yet tested |
| --- | --- |
| Native API and mixed-SDK behavior | Exercise the selected native APIs and two actual SDK families concurrently in one source-validated review. Preserve binding identity, reasoning, continuation metadata, capabilities, and selected credentials. |
| Process crash during a model request | Reopen only explicitly authorized state. Account for the interrupted attempt, possible duplicate billing, and remaining budget without silently switching bindings. |
| Crash during a tool call | Apply the declared replay policy. Reconcile unsafe or unknown effects before proceeding. Do not rerun publication or grant broader tool access. |
| Deadline or cancellation across restart | Retain the original bounded run authorization. A restart must not reset counters, extend the deadline, or resume work after cancellation without explicit new authority. |
| MCP lifecycle | Bound discovery, schemas, arguments, output, queues, retries, and elapsed time. Prove cancellation and cleanup of owned real subprocesses and HTTP work. |
| Persisted source identity | Resume against the same immutable capture, configuration identity, and policy version. Refuse incompatible state rather than silently reviewing a different revision. |
| Persistence and disclosure | Redact selected credentials before any write, including logs, errors, task checkpoints, and model/tool state. Keep publication credentials absent and telemetry default-off and content-free. |
| Storage failure and contention | Fail an incomplete run truthfully on write failure or incompatible schema. Establish a trusted single-writer strategy and bounded disk/memory use. A model result not durably committed must not become authoritative output. |
| Installed distribution | Test actual installed Node and Bun launch paths, Docker contents and behavior, and clean versioned stdio RPC output. Source imports do not establish these results. |
| Artifact and publication guards | Reject invalid finding evidence and stale or unauthorized publication. A failed publication must leave completed validated artifacts available. |

Crash recovery must be tested by interrupting real owned processes in temporary fixtures, not by replaying a transcript alone. Loopback model/MCP fixtures and fault injection do not establish live provider quality, billing behavior, or real forge publication.

## Decisions still needed from the owner

| Decision | Proposed next step | Owner and handoff |
| --- | --- | --- |
| Is cross-process review resumption required in production? | #277 proves a synthetic process-recovery mechanism. Production review resumption and RPC-disconnect behavior remain undecided. | Owner decision before production implementation. |
| Which runtime should be selected? | Selection is deferred. Keep direct SDKs plus Effect as the baseline while retaining Pi Durable as an inactive experiment for later implementation comparisons. Multiple shipped runtime modes are not approved. | Owner decision and any policy-change approval before adoption. |
| Which SDK families, APIs, and versions? | Compare the selected approach against OpenAI Chat Completions/Responses, Anthropic Messages, and Gemini. Review Effect 3/4 peers, current Vitest/TypeScript/Bun, licenses, and image impact before selecting pins. | N01 acceptance still gates #255 and broader model/tool-runtime integration. The scoped #242 MCP contract and dependency selection are already accepted. Mixed-SDK proof remains #258, 233-D. |
| What replaces temporary warmup-only stopping? | Agree when a run stops after diagnostics and when it may proceed into review. No runtime may silently change that behavior. | N01 decision consumed by #259 and #260. |
| What migrates in public configuration and output? | Define the minimum versioned binding, prompt, artifact, failure, and continuation metadata changes, including preserved or explicitly deferred public behavior. | N01 matrix and conformance examples before dependent implementation. |

This record covers the runtime alternative and its inactive experiment only. It does not supply N01's complete module/capability/migration matrix or accepted model-driver examples. Existing production `unknown` declarations are not replaced with experimental schemas.

## Current recommendation

Keep direct SDKs plus Effect as the production policy baseline. Retain the Pi Durable experiment for later comparison without treating its successful recovery probe as a runtime-selection decision or a substitute for #255.

If the owner later selects Pi Durable, first agree production recovery requirements, propose the exact affected policy diffs, and obtain approval for the remaining conformance work. Do not add its scheduler alongside an independently running Redline model/tool loop.

## Sources and evidence limits

- [Owner-requested alternative in #241](https://github.com/dragoscirjan/redline/issues/241#issuecomment-7249466249).
- [Initiative execution plan](https://github.com/dragoscirjan/redline/issues/234#issuecomment-7054237458).
- [Pi Durable README at source commit `b9aae35`](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/durable/README.md).
- [Pi Durable package manifest at the same source commit](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/durable/package.json).
- [pi-ai package manifest at the same source commit](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/ai/package.json).

The source links identify inspected upstream code. #277 separately installs the published version-1.7.0 development packages under the frozen lockfile and executes the synthetic recovery tests described above. No live model call, provider billing check, performance benchmark, production-runtime conformance test, or forge publication is part of that evidence. The broader conformance table remains proposed acceptance evidence, not a passing production test matrix.
