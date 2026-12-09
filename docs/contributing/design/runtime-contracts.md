---
search: false
---

# Conversation contract and Pi Durable integration

Design record. Proposed behavior is not a user interface; implemented portions are identified below.

Use this record to distinguish native model drivers, the implemented direct conversation module, and the proposed durable executor. The owner approved the shared contract and Pi Durable scaffold in [#277](https://github.com/dragoscirjan/redline/issues/277), following the runtime comparison from [#241, N01](https://github.com/dragoscirjan/redline/issues/241).

::: warning Direct conversation module, not durable activation
`ConversationRunner` is the shared interface. [#243](../conversations.md) now implements `ModelConversation` with direct SDKs, MCP and Effect, returning candidate JSON. `PiDurableConversation` still returns an explicit `Not implemented` failure. There is no Pi Durable dependency, runtime selector, durable storage or durable CLI integration. The separate [direct-runtime local review application](../../get-started/first-review.md) is now implemented. Production policy remains direct SDKs and MCP with Effect managing bounded execution. This contract does not approve production Pi Durable activation or change that policy.
:::

The earlier standalone recovery probe has been removed with its development dependencies. Its historical test results do not establish that the integrated executor works.

## Separate the two boundaries

| Boundary              | Responsibility                                                                                                                    | Current declaration                                                                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native model driver   | Execute one native model turn and report the selected binding's capabilities. Do not run a tool loop or silently switch bindings. | `ModelDriver` in `src/model-runtime/types.ts`; the [OpenAI module](../model-drivers.md) implements native Chat/Responses. Anthropic and Gemini remain scaffolds. |
| Conversation executor | Own the bounded sequence of model turns and approved tool calls for one binding, using the supplied tools and run budget.         | `ConversationRunner` in `src/model-runtime/conversation.ts`.                                                                                                     |

Pi Durable is a conversation-execution candidate, not another provider-specific driver. Persisting a single `generate()` call is technically possible, but would not by itself restore its caller's conversation or the overall review workflow. A separate pi-ai driver is not required for the proposed custom-task integration.

### Shared public contract

The interface preserves the existing scoped run signature:

```typescript
export interface ConversationRunner {
  run(
    binding: ResolvedModelBinding,
    request: ConversationRequest,
    context: ConversationContext,
  ): Effect.Effect<ConversationResult, Error, Scope.Scope>;
}
```

`ConversationContext` supplies the selected `ModelDriver`, `ToolDispatcher`, trusted `ToolExecutionContext`, and `RunBudget`. `ReviewDependencies.conversation` and `ReviewEngineContext.conversation` depend on `ConversationRunner`, not a concrete class. The context remains live application state, not a serialization format.

| Implementation          | Location                            | Status                                                                                                        |
| ----------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ModelConversation`     | `src/model-runtime/conversation.ts` | Implemented direct-SDK/Effect module. `run()` returns bounded candidate JSON, not a validated review.         |
| `PiDurableConversation` | `src/model-runtime/pi-durable.ts`   | Planned custom-task executor behind the same contract. `run()` fails explicitly without importing Pi Durable. |

[The direct conversation module](../conversations.md) now defines version-1 `ConversationRequest` and `ConversationResult` payloads and shared `RunBudget` snapshots. They are in-memory candidate-execution contracts, not review artifacts or restart schemas. The [single-turn OpenAI contract](../model-drivers.md) now defines model bindings, requests, responses, failures and opaque native continuation independently. None of those types is a durable run/persistence schema. The conversation interface preserves the integration point; it does not yet specify a restart API or durable state schema.

## Proposed Pi Durable implementation

The owner wants to compare implementations later and has not selected a production replacement. The proposed integration uses Pi Durable custom tasks to call Redline's existing native drivers and dispatcher:

```text
ReviewEngine
  -> one ConversationRunner implementation
       -> ModelConversation, direct Effect execution
       or
       -> PiDurableConversation, checkpointed custom tasks
            -> selected ModelDriver.generate()
            -> ToolDispatcher.call()
  -> Redline finding validation, coverage checks, and authoritative JSON
```

The direct-SDK local-review branch now executes. The Pi Durable branch remains a target design, not a working call chain. Trusted application composition would choose one implementation for a conversation. Reviewed source, model output, and tool results cannot choose it, change bindings, or select policy. There is no new public configuration flag or plugin registry.

### Execution ownership

| Area                    | Current direct-SDK/Effect target                                                                                                   | Proposed durable executor, subject to implementation approval                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model protocols         | Native drivers preserve API-specific reasoning, continuation, usage, failures, and selected credentials.                           | Custom phases call those same drivers. Do not replace the #255 boundary with pi-ai types.                                                                                                                 |
| Model/tool progress     | Redline owns the conversation; Effect manages lifecycle and retries.                                                               | Redline defines the conversation phases; Pi Durable schedules and checkpoints them. Effect manages the outer application scope and owned resources, with an explicit cancellation bridge.                 |
| Tool access             | The scoped MCP client and captured-source dispatcher enforce trusted profile permissions and bounded calls.                        | Reuse that dispatcher and reconnect through trusted configuration after restart. Do not enable package-provided shell, codemode, or extra MCP tools.                                                      |
| Budgets and retries     | One application allowance includes all stages, SDK attempts, and transport retries.                                                | Preserve the same allowance and original deadline in durable accounting. Reserve attempts before effects. Neither Effect nor a driver may independently retry the same operation outside that accounting. |
| Results and publication | Redline validates captured-byte evidence and coverage before authoritative output. Publication is a separate authorized operation. | Keep the same checks after recovery. A checkpoint or terminal task result is not a validated finding or publication authorization.                                                                        |

These future scheduling responsibilities differ from the current Effect-only policy. Production adoption still requires explicit owner approval of exact affected instruction diffs, capability contracts, dependencies, and security decisions. The scaffold grants none of that authority.

### Why not use the built-in Pi agent loop now?

Pi Durable's built-in generation resolves models through pi-ai and owns generation, tool, retry, and compaction tasks. Its custom tasks instead allow application-defined phases around external effects. The latter fits the existing native-driver and dispatcher contracts without an additional provider adapter.

The built-in loop remains a broader alternative for a later comparison, not the contract selected here. It also commits streaming partial responses automatically. Any adoption must prove selected-credential redaction happens before those writes, not only before rendering the final report.

## Requirements before implementation

The future durable state and lifecycle contracts must resolve all of the following before a runnable durable executor is claimed. These are not claims about the implemented non-durable conversation module:

- Define versioned run and conversation identities, including immutable capture, policy, configuration, profile, binding, native API, and supported continuation state. Reject incompatible or unauthorized state before scheduling. Do not serialize SDK clients, MCP sessions, execution contexts, or credential values.
- Redact selected credentials before every durable write, including model/tool output, partials, errors, diagnostics, and checkpoints. Keep publication credentials outside model/tool state and telemetry default-off and content-free.
- Preserve the original deadline, cancellation state, and cumulative call/token/byte/cost allowances across restart. An interrupted request may already have been processed or billed. Recovery must not imply exactly-once execution or billing.
- Declare which tools are safe to replay. Reconcile unsafe or unknown interrupted effects before proceeding; do not infer replay safety from a tool name or silently grant additional permissions. A stable idempotency key alone is not proof of deduplication.
- Connect cancellation to native SDK requests and owned MCP work. Recreate resources through trusted configuration, verify cleanup, and never affect unrelated processes. A cancelled run must not restart without new authority.
- Specify storage ownership, a single-writer strategy, size and retention bounds, schema migration, write-failure behavior, and trusted output paths. Upstream process-crash recovery is not a host/power-loss guarantee or a Redline storage design.
- Define how the review coordinator restores file progress and the shared allowance. Conversation recovery alone must not reset overall review accounting or omit coverage. Revalidate recovered candidates against captured source before authoritative output.
- Preserve binding-local reasoning and native controls. The required concurrent two-SDK-family review remains separate acceptance evidence; two providers or endpoints behind one abstraction do not prove it.

The scoped [MCP contract](../mcp.md) and [OpenAI driver contract](../model-drivers.md) remain independent module contracts. #255 implemented the first SDK family while deferring configuration migration. The owner subsequently approved the [local configuration, CLI and artifact contract for #262](./local-review-contract.md). The local application now consumes #259's `ready`/`blocked` warmup gate. Required failures block and optional failures warn. This does not reopen tool permissions, complete the broader migration matrix, enable publication or establish mixed-SDK acceptance.

## Check the current scaffold

Use the approved [contributor setup](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md#setup-and-development). From the repository root, run:

```bash
mise run typecheck
mise exec -- pnpm exec vitest run src/application/budget.test.ts src/model-runtime/conversation.test.ts src/model-runtime/conversation.integration.test.ts src/application/composition.integration.test.ts package.integration.test.ts --coverage.enabled=false
```

The expected result is successful type checking and passing conversation, scaffold and package tests, not a completed review. The agreed test boundaries are:

| Test boundary                       | Evidence                                                                                                                                                   | Does not establish                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Shared `ConversationRunner.run()`   | Direct execution returns candidate JSON through real SDK/MCP loopbacks with bounds and cancellation. Pi Durable rejects execution explicitly.              | Live providers, durable persistence/recovery, or successful validated reviews.  |
| Application/review-engine injection | Type checking verifies dependencies use the shared interface. Vitest alone does not check these erased TypeScript contracts.                               | Working application composition or review orchestration.                        |
| Installed Node/Bun packages         | The shared modules and durable scaffold import safely without Pi Durable, pi-ai, or Chord. Installed Node/Bun execute direct native SDK/MCP conversations. | Durable Bun support, native API compatibility, Docker execution, or sandboxing. |

The public boundaries were checked in red/green slices. Direct conversation loopbacks and installed Node/Bun calls now have [their own evidence](../conversations.md#verify-without-live-services). Conversation-integrated crash/restart, durable redaction/cancellation, storage failure/contention, installed durable-runtime, and durable-artifact validation scenarios remain unimplemented and unverified. Local non-durable review validation and installed CLI loopbacks now have [their own evidence](../quality.md). Direct execution tests do not establish durable conformance. OpenAI single-turn loopbacks and MCP module checks retain their separate evidence. Live/paid models, actual forge publication, Docker build/run, and performance/quality comparisons retain separate approvals.

## Sources and evidence limits

Research inspected the published Pi Durable `1.7.0` package and the following pinned upstream sources. Those observations are not selected installation pins or proof of Redline compatibility:

- [Custom durable-task example](https://github.com/earendil-works/pi/blob/ec4f8c0e338a2ce4f7341169f22c4e071139513e/packages/durable/test/examples/11-tasks.ts#L10-L61) demonstrates intent, effect, and checkpoint sequencing.
- [Task commit specification](https://github.com/earendil-works/pi/blob/ec4f8c0e338a2ce4f7341169f22c4e071139513e/packages/durable/docs/spec.md#L2309-L2320) defines atomic state transitions around application effects.
- [Built-in generation specification](https://github.com/earendil-works/pi/blob/ec4f8c0e338a2ce4f7341169f22c4e071139513e/packages/durable/docs/spec.md#L5070-L5092) describes pi-ai model integration and persisted progress.
- [Generation implementation](https://github.com/earendil-works/pi/blob/ec4f8c0e338a2ce4f7341169f22c4e071139513e/packages/durable/src/harness/generation.ts#L754-L811) commits streaming partials before the terminal response.
- [Storage documentation](https://github.com/earendil-works/pi/blob/ec4f8c0e338a2ce4f7341169f22c4e071139513e/packages/durable/README.md#storage) describes storage adapters and single-writer limits.

The upstream API is experimental. Custom tasks calling Redline's native drivers are an architecture proposal supported by the task API, not an executed integration. Production runtime selection remains deferred.
