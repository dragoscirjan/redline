# Compare the runtime approaches

Use this draft to decide how Redline should run model/tool conversations before implementing dependent tasks. It starts the decision record for [#241, N01](https://github.com/dragoscirjan/redline/issues/241). It does not complete that issue.

::: warning Draft, not an accepted runtime contract
The current policy requires direct model SDKs and MCP, with Effect managing bounded execution. Pi Durable is an owner-requested alternative to evaluate, not an approved dependency. No installation, runtime activation, or change to review policy is authorized by this page.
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

The inspected source declares Pi Durable `1.7.0`, Node `>=22.19.0`, and an MIT license. Its dependencies include Chord, pi-ai, pi-codemode, pi-schema, pi-telemetry, Photon, and diff. The pi-ai manifest in that source declares OpenAI, Anthropic, Google GenAI, and other provider dependencies. These are source observations, not selected pins or a completed transitive license, security, or image-size assessment.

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
| Policy status | Required by `AGENTS.md` and `CONTRIBUTING.md`; implementation is unfinished. | Conflicts with the current prohibition on a new production harness. Adoption requires exact-path/diff approval for affected instruction changes before implementation. |

The owner selected comparison followed by choosing one architecture. Supporting both as shipped runtime modes is not part of this scope. No user-facing runtime selector, new configuration key, or default is specified here.

## Evidence required before choosing Pi Durable

Start with documentation and source inspection. Do not install the inventory merely to compare it. Any runnable experiment needs a bounded accepted specification and the applicable workspace, installation, and network approvals.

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
| Is cross-process review resumption required now? | Choose required, optional later, or out of scope. State whether recovery after client disconnect differs from recovery after process death. | Owner decision recorded in N01. Implementation evidence belongs to the approved runtime task. |
| Which runtime should be selected? | Compare the direct-SDK/Effect baseline with the Pi Durable replacement candidate, then accept, reject, or defer the candidate. The owner has chosen to select one architecture, not ship both. | Owner decision and any policy-change approval before adoption. |
| Which SDK families, APIs, and versions? | Compare the selected approach against OpenAI Chat Completions/Responses, Anthropic Messages, and Gemini. Review Effect 3/4 peers, current Vitest/TypeScript/Bun, licenses, and image impact before selecting pins. | N01 acceptance still gates #255 and broader model/tool-runtime integration. The scoped #242 MCP contract and dependency selection are already accepted. Mixed-SDK proof remains #258, 233-D. |
| What replaces temporary warmup-only stopping? | Agree when a run stops after diagnostics and when it may proceed into review. No runtime may silently change that behavior. | N01 decision consumed by #259 and #260. |
| What migrates in public configuration and output? | Define the minimum versioned binding, prompt, artifact, failure, and continuation metadata changes, including preserved or explicitly deferred public behavior. | N01 matrix and conformance examples before dependent implementation. |

This draft covers the runtime alternative only. N01 still needs its complete module/capability/migration matrix and accepted contract examples. Existing `unknown` declarations are not replaced with speculative schemas here.

## Current recommendation

Keep direct SDKs plus Effect as the policy baseline while evaluating Pi Durable as an alternative architecture. First decide whether durable resumption is required for the initial review engine. Then compare the implementation and operating costs against that requirement.

If the owner selects Pi Durable, propose the exact affected policy diffs and a bounded conformance experiment. Do not add its task scheduler alongside an independently running Redline model/tool loop. If the alternative is deferred or rejected, retain the rationale and continue with the accepted direct-SDK contracts.

## Sources and evidence limits

- [Owner-requested alternative in #241](https://github.com/dragoscirjan/redline/issues/241#issuecomment-7249466249).
- [Initiative execution plan](https://github.com/dragoscirjan/redline/issues/234#issuecomment-7054237458).
- [Pi Durable README at source commit `b9aae35`](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/durable/README.md).
- [Pi Durable package manifest at the same source commit](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/durable/package.json).
- [pi-ai package manifest at the same source commit](https://github.com/earendil-works/pi/blob/b9aae35961ad04dac4eba04fd64e66678efe9d12/packages/ai/package.json).

The external package versions above identify inspected source, not a verified npm release or approved installation. No Pi Durable execution, restart test, compatibility benchmark, paid model call, or live publication was performed for this comparison. The listed conformance scenarios are proposed acceptance evidence, not passing tests.
