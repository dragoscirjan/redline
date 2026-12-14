---
search: false
---

# Architecture and implementation status

Historical architecture and retained evidence. For the current runtime, use the [engineering overview](https://github.com/dragoscirjan/redline/blob/main/arch/overview.md) and [document catalog](https://github.com/dragoscirjan/redline/blob/main/arch/index.md). This page preserves earlier explanations, diagrams and incoming anchors.

The diagrams on this page describe source pinned to [commit `686ccc2`](https://github.com/dragoscirjan/redline/tree/686ccc2706629ca46685771ac0fbe07f8eb76ad7). They describe that historical checkpoint, not the subsequently implemented [MCP module](./mcp.md), [native OpenAI driver](./model-drivers.md), [bounded conversation module](./conversations.md), [warmup diagnostics](./warmup.md), or [local review command](../get-started/first-review.md). The [capture lifecycle](./capture.md#capture-lifecycle) is explained beside its module API.

[Issue #234](https://github.com/dragoscirjan/redline/issues/234) defines one shared review engine for local CLI, Docker, stdio RPC and later forge/editor integrations. The local CLI now composes capture, warmup, bounded conversations, source validation and JSON/Markdown persistence. Other entrypoints and several adapter declarations remain unfinished.

## Working behavior

`src/revision-source/git.ts`, `src/context-bundle.ts` and `src/review-eligibility.ts` implement bounded immutable Git capture and deterministic context bundles. See [Git capture](./capture.md) for the API, artifacts, privacy requirements and tested limits.

`src/mcp/` implements shared MCP connections, discovery, dispatch and captured-source tools without independent default resource caps. See [MCP configuration, lifecycle and evidence](./mcp.md). The local application now wires it through explicit trusted configuration.

`src/model-runtime/drivers/openai.ts` now implements single-turn native Chat Completions and Responses through `openai@7.65.0`. See the [module contract, limits and fixture evidence](./model-drivers.md). It does not run tools, conversation orchestration, or a review. `ModelConversation` now composes native turns and trusted tool dispatch through Effect, using an injected `RunBudget`. See [conversation inputs, candidate output and bounds](./conversations.md). The remaining native drivers and Pi Durable executor stay unimplemented.

The [warmup module](./warmup.md) now executes model-driven diagnostic operations and persists validated, redacted reports. The local application consumes its `ready`/`blocked` gate before reviewing files.

The CLI supports help/status and [local Git review](../get-started/first-review.md). `createReviewLayer` composes one bounded Effect application. Core issues an immutable validated/redacted presentation handle after captured-source checks. Pure terminal, file-Markdown and GitHub-body formatters consume that handle, not raw model output or parsed JSON. RPC and publication remain unavailable. Docker packages this application as a [Linux amd64 local-review candidate](./cli-docker-candidate.md), with separately approved build/run evidence. Production review/release workflows remain parked.

![Working command and module entry paths. The CLI does not call capture; the capture module reads a repository and writes artifacts.](/diagrams/scaffold-overview.svg)

[Open the full-size module diagram](/diagrams/scaffold-overview.svg).

At the diagram's pinned checkpoint, the two entry paths were separate and the Node/Bun CLI only provided help/status. Current local reviews also call capture through the shared application. A module caller constructs `GitRevisionSource` and calls `capture(signal)`; this is not a capture command or stable package export. The capture module groups `GitRevisionSource` and `buildBundle`. The Git adapter groups `GitCommand` and capture's `BundleGit` callbacks. Direct repository-file reads apply only when working-tree changes are selected, not for committed revisions.

Capture does not execute reviewed code. This is not an operating-system sandbox guarantee.

## Intended composition

```text
trusted startup configuration
  -> one model configuration, execution profile and one shared run budget
  -> createReviewLayer(configuration, ReviewDependencies)
       revision source
       model-driven warmup -> tools / selected code-context provider
       review engine -> binding-local model conversation -> native driver / tools
       central validation -> remediation / synthesis -> authoritative JSON writer
       optional result reuse and content-free operational events

validated authorized artifact + separate publication authorization
  -> PublicationService(PublicationDependencies)
       artifact validation / revision and ownership guards
       selected forge publisher

CLI / stdio RPC / shared editor client
  -> the same application, not separate review engines
```

The local review portion now executes through this dependency structure. RPC, publication, answer reuse and operational-event export remain proposed or gated. `ReviewDependencies` has no publisher. `PublicationDependencies` has no model drivers or MCP client. Publication replay must not rerun models or infer findings from Markdown. These declarations express the boundary; they do not implement or prove authorization.

The implemented MCP slice uses SDK `1.32.2` and Zod `4.6.7` alongside Effect `4.1.5`. It is intended to own application lifecycle, scopes, expected operational failure, bounded concurrency, deadlines and shared retry accounting. SDKs should own transport and native protocol details. Pure validators, synthesis and formatters remain ordinary functions. Do not introduce a runtime per helper or a second SDK agent loop.

### Declared review class relationships

::: warning Declarations, not live calls
At the diagram's pinned checkpoint, concrete review, model-conversation, tool-dispatch and MCP methods failed with `Not implemented`. MCP, tool dispatch, direct-SDK/Effect conversations and the local review application are now implemented. Other entrypoints remain unfinished. The current conversation injection contract is `ConversationRunner`; the pinned diagram still names the earlier concrete `ModelConversation`. The historical arrows describe declarations, not a working review pipeline.
:::

![Selected review class and interface relationships. Context interfaces name dependencies; concrete methods accept those contexts but are not implemented.](/diagrams/review-collaboration.svg)

[Open the full-size class diagram](/diagrams/review-collaboration.svg).

- Solid association arrows name a field on the source interface. For example, `ConversationContext.tools` has type `ToolDispatcher`.
- Dashed dependency arrows identify a method's context parameter. They do not mean asynchronous execution.
- The context objects declare selected drivers, captured source, permissions, and budgets. Their fields do not prove that permissions or shared budgets are enforced.
- Only selected members are shown. Parameter types and the generic error/scope arguments of `Effect.Effect` are omitted for readability.

The [pinned composition factory](https://github.com/dragoscirjan/redline/blob/686ccc2706629ca46685771ac0fbe07f8eb76ad7/src/application/composition.ts#L18-L38) threw before implementation. The current factory provides a working local application. The default unconfigured `ReviewApplication.layer` still refuses execution without explicitly selected trusted dependencies.

## Source map

The source contains implemented local-review modules and remaining adapter declarations. The [local contract](./design/local-review-contract.md) records configuration and artifact migration. Unfinished adapters fail explicitly and do not activate from importing modules.

| Files                                                                                         | Intended responsibility                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `application/configuration.ts`                                                                | Implemented private-user `redline.json` default, explicit path override and selected environment references. Offline-profile provisioning remains unavailable.                                                                                             |
| `application/budget.ts`                                                                       | Implemented shared review/conversation allowance, reservations, usage and original deadline, including bounded finalization.                                                                                                                               |
| `application/warmup.ts`                                                                       | Implemented model-driven diagnostics and `ready`/`blocked` service gating. Report validation/persistence lives in `review/warmup-report.ts` and `review/warmup-artifact.ts`; CLI diagnostics/progress lives in `reporter/cli/warmup.ts`.                   |
| `application/composition.ts`                                                                  | Explicit application dependencies and the shared Effect layer factory.                                                                                                                                                                                     |
| `model-runtime/types.ts`, `contracts.ts`, `output.ts`                                         | Typed single-turn bindings, requests, responses, failures and bounded runtime/JSON validation.                                                                                                                                                             |
| `model-runtime/bindings.ts`                                                                   | Implemented single-model and selected credential-reference resolution without provider substitution.                                                                                                                                                       |
| `model-runtime/conversation.ts`                                                               | Shared scoped `ConversationRunner` contract and implemented direct-SDK/Effect candidate executor. Its `conversation/` folder holds input/route preparation.                                                                                                |
| `model-runtime/pi-durable.ts`                                                                 | Unfinished `PiDurableConversation` behind the same contract, not a native model driver or an installed durable runtime.                                                                                                                                    |
| `model-runtime/drivers/openai.ts`, `model-runtime/drivers/openai/`                            | Native Chat/Responses entrypoint with provider-private transport, state, schema checks, tests and wire fixtures in its dependency folder.                                                                                                                  |
| `model-runtime/drivers/anthropic.ts`                                                          | Intended native Messages boundary.                                                                                                                                                                                                                         |
| `model-runtime/drivers/gemini.ts`                                                             | Intended native generateContent/streaming boundary.                                                                                                                                                                                                        |
| `mcp/`                                                                                        | Implemented scoped connections, selected-tool dispatch and captured-source reads under trusted profiles with shared MCP accounting. The local application supplies capture fingerprints, selected credentials, scope ownership and a shared run allowance. |
| `code-context/provider.ts`                                                                    | Selected indexing/query observations and bounded source-resolved context, not a restored host-indexing pipeline.                                                                                                                                           |
| `review/types.ts`, `engine.ts`                                                                | Implemented per-file/change orchestration, bounded retries/concurrency, coverage and fixed verdict derivation.                                                                                                                                             |
| `review/report.ts`                                                                            | Implemented bounded candidate parsing, authoritative changed-line checks and captured-source evidence validation.                                                                                                                                          |
| `review/remediation.ts`, `synthesis.ts`                                                       | Source-backed suggestions/fix prompts and deterministic cross-file grouping/budgets.                                                                                                                                                                       |
| `review/writer.ts`                                                                            | Create-only JSON/Markdown persistence. `review/validated-report.ts` owns source revalidation, redaction and immutable presentation handles. Replay reads remain unavailable.                                                                               |
| `review/policy.ts`, `diagnostics.ts`                                                          | Fixed policy/trusted focus and bounded pre-produced diagnostic import.                                                                                                                                                                                     |
| `review/reuse.ts`                                                                             | Compatible trusted answer reuse, separate from provider-owned index persistence.                                                                                                                                                                           |
| `reporter/cli/format.ts`, `reporter/file/format.ts`, `reporter/github/format.ts`              | Implemented pure validated-projection formatters with terminal sanitization, quoted Markdown and scoped GitHub bodies/markers. No JSON writes or publication transport.                                                                                    |
| `publish/types.ts`, `service.ts`                                                              | Native forge transport contracts and separately authorized artifact publication.                                                                                                                                                                           |
| `publish/github.ts`, `forgejo-gitea.ts`, `gitlab.ts`, `bitbucket-cloud.ts`, `azure-devops.ts` | Named forge boundaries with their native identity, position and capability differences retained.                                                                                                                                                           |
| `rpc/service.ts`                                                                              | Internal handlers targeting the existing protocol-1.0 contract, not a new wire schema.                                                                                                                                                                     |
| `editor/client.ts`                                                                            | Shared explicit-review/query/cancel/navigation/edit client boundary.                                                                                                                                                                                       |
| `observability/service.ts`                                                                    | Allowlisted operational metadata and explicitly consented telemetry export.                                                                                                                                                                                |
| `revision-source/jujutsu.ts`, `mercurial.ts`                                                  | Later native VCS capture, not Git conversion or implicit colocated-Git fallback.                                                                                                                                                                           |

The OpenAI driver selects the official `openai@7.65.0` SDK; Anthropic and Gemini remain prototypes. Two OpenAI native protocols are still one SDK family and do not satisfy the required proof of two real SDK families in one concurrent validated review. Native OpenAI SDK loopback calls are implemented, not that broader review proof. MCP/tool execution and selected-tool permissions have their own [implemented module and fixture evidence](./mcp.md#verify-the-module).

Forgejo/Gitea sharing still requires separate capability fixtures. GitLab self-managed versions, Bitbucket Server/Data Center and Azure DevOps deployment/auth variants are not implicitly supported. Jujutsu/Mercurial demand and activation gates remain. Source prototypes do not activate an integration.

### Entrypoints and dependency folders

Driver entrypoints stay together in `src/model-runtime/drivers/`. OpenAI-specific implementation dependencies and tests sit one level below its entrypoint, without repeating the provider name in every filename:

```text
drivers/
├── anthropic.ts
├── gemini.ts
├── openai.ts
└── openai/
    ├── schema.ts
    ├── state.ts
    ├── transport.ts
    ├── wire.fixture.ts
    ├── driver.integration.test.ts
    ├── output.integration.test.ts
    ├── security.integration.test.ts
    └── wire.integration.test.ts
```

`openai.ts` remains the module callers import. Its dependency folder does not add a wrapper or a second entrypoint. Shared contracts, validation and model fixtures remain at `src/model-runtime/`, outside any provider's private folder. This keeps the main modules visible while grouping files that support only one provider.

## Contract reuse and deferred shapes

The neutral finding/evidence/verification/remediation/synthesis declarations are taken from `src.pre-v4/review/types.ts`. Provider-neutral graph references and evidence-request directions are retained from the archived code-context contracts. Per-file document versions 4, 3 and 2 are declared without changing their fields. Their parsers and validators are not implemented by copying declarations.

The historical prototype left aggregate report/driver metadata migration unsettled. The implemented local contract now defines the version-4 aggregate and version-6 file records described in the [artifact reference](../reference/artifacts.md). The [OpenAI module contract](./model-drivers.md) defines explicit capability declarations and opaque binding-local continuation for the first SDK family. Cross-family continuation semantics, cache identity, publication receipts, privacy events and editor projections remain gated. Local configuration/flags and provenance emission now have accepted contracts; replay trust enforcement and publication remain unimplemented. The scoped MCP configuration is defined separately in [its accepted contract](./mcp.md). These use named `unknown` aliases where no schema has been agreed. They are not nominal types, runtime validation or evidence of authorization. Do not access or persist their fields until their specification is accepted.

No fake legacy harness values, default endpoints, role routes, output modes, cache TTLs, collector settings or credential formats were invented. MCP protocol validation belongs to the SDK; Zod validates the bounded tool-schema subset and tool arguments/results. The shared `src/schema.ts` adapter preserves the existing JSON Schema wire contracts without coercion, default insertion, or unknown-field stripping. Project-owned validation no longer imports Ajv; SDK transitive dependencies remain SDK-owned. This does not replace finding/report validation. The existing authoritative schema remains the reuse baseline until an explicitly versioned migration.

## Unfinished bodies

The remaining prototype methods return an intended result type but fail explicitly with `Not implemented`. They do not return empty reviews, success receipts, available capabilities or fake cache misses. No failure occurs merely because a module is imported.

The earlier checkpoint left `ReviewApplication.review(request)` and CLI composition unfinished. They now execute local Git reviews: `createLocalReviewLayer` supplies trusted dependencies through `createReviewLayer`. The application scope owns Git capture, cancellation and disposal. Non-Git VCS prototypes remain unfinished; the working Git adapter is not replaced by those declarations.

The RPC prototype targets JSON-RPC 2.0, Content-Length stdio and protocol 1.0 one-shot/persistent semantics. It does not implement framing, queues or lifecycle behavior and does not replace the delivered contract with LSP. The shared editor declaration does not select LSP/ACP or add native VS Code, Zed or Neovim packages. Those require the transport/capability decisions in #182-A and #234.

## Tests and evidence limits

`src/application/composition.integration.test.ts` checks public type contracts and explicit unfinished-call failures. It does not assert provider compatibility, review quality, successful privacy filtering or publication. `package.integration.test.ts` checks that every approved module is compiled/shipped and imports safely under offline-installed Node and Bun. The existing real Git capture, CLI behavior, archive exclusion and owned-process cancellation checks remain active.

The project uses the approved Vitest 4 stack and tests Effects directly. The MCP slice adds one SDK, without `@effect/vitest`, an editor toolchain, installer or new test framework. Builds discover active `src/**/*.ts`, excluding colocated tests and fixtures, not the parked source. Vitest discovers colocated project `*.test.ts` files while excluding archived and imported skill suites. Bats checks live beside the CLI in `bin/`.

A passing typecheck/import/failure test is not feature completion. Additional SDK families, mixed-SDK review execution, editor behavior, live forge publication and Windows stdio behavior remain unverified or unimplemented. Network-disabled Linux amd64 Docker acceptance is recorded separately in the [candidate guide](./cli-docker-candidate.md#evidence-and-recovery); it does not establish live-provider Docker behavior. Direct conversations have their own [real SDK/MCP loopback and installed-package evidence](./conversations.md#verify-without-live-services). MCP fixtures and installed Node/Bun tests establish only the module behavior described in [its evidence limits](./mcp.md#verify-the-module).

## Diagram sources and regeneration

Editable Archify specifications are in `docs/diagrams/`. The site uses the exported SVGs in `docs/public/diagrams/`. Local interactive HTML, browser captures, and receipts stay in ignored `.archify/` directories. The SVGs retain Archify's embedded software notices; do not strip them or edit the generated SVG by hand.

Before changing a specification, inspect its cited source. Keep its credential-free repository identity and committed revision accurate. Recheck the source ranges when changing the pin. Do not cite uncommitted code as evidence for a committed revision.

For example, run this POSIX-shell sequence from the approved worktree with Node, Chromium, and the pinned Git commit already available locally. Do not install tools or fetch missing history implicitly:

```sh
skill=.agents/skills/archify
spec=docs/diagrams/scaffold-overview.json
output="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).meta.output)' "$spec")" &&
review=".archify/diagram-refresh-$(date +%Y%m%d-%H%M%S)" &&
node "$skill/bin/archify.mjs" finalize architecture "$spec" "$output" \
  --repo-root . --quality showcase --out-dir "$review" --json &&
node "$skill/bin/export-svg.mjs" "$output" "$review/scaffold-overview.svg" auto &&
node scripts/docs/normalize-diagram-svg.mjs "$review/scaffold-overview.svg"
```

The export cleanup removes trailing CSS whitespace and empty layout indentation only. It preserves complete metadata, software notices, titles, descriptions, and text blocks byte-for-byte. It adds no dependency or global formatting gate.

A failed command is not a successful diagram. The chained commands stop before later export steps on failure. Review the new SVG at the documentation's reading size before replacing the matching public asset. Use the specification's `diagram_type` for the sequence or class diagram. Keep browser evidence in a fresh review directory after each changed candidate.

Run `mise run validate` after updating the assets and links. Archify checks source references against the committed pin during generation. The normal test suite checks SVG accessibility and notices, explicit revision metadata, current source paths/ranges, and navigation. It does not run Archify, start a browser, or fetch historical commits in CI.

A documentation build, browser check, and visual review are different evidence. None proves that an unfinished runtime works.

## Reuse and preservation

- Working capture was adapted from the archived Git adapter, Git-only process helpers, bundle builder and eligibility policy. Its implemented bodies are unchanged by the added prototypes.
- The offline package fixture adapts the archived package/npm dependency helpers without registry access or checkout symlinks.
- Existing CLI bodies, launchers, build script, capture tests, container definitions and test configuration are preserved by this architecture-only follow-up.
- No active module imports archived code or uses it as a fallback. The manifest records the two owner-approved archive exceptions described below.
- Protected instructions are reconciled with current `main` under the owner's exact-diff approval. They distinguish the active scaffold from the future runtime and retain the security, validation, and publication gates.

### Archive identities and exceptions

The [historical archive manifest](https://github.com/dragoscirjan/redline/blob/27eac78d3bab6c304951cea776af92dc5ebce14b/archive/pre-v4/manifest.json) records baseline commit `8986941ea0294b6da356ec6dd6aa43bfc047ad49`, snapshot paths, original checksums, and the active paths for documented reuse. Original snapshot hashes remain unchanged.

Two approved exceptions explain differences from that baseline:

- `archive/pre-v4/mise.toml` retains the owner's added `[task.build]` block and validation-array formatting. The manifest records both the baseline and retained SHA-256 hashes. This historical file is not active task configuration.
- `archive/pre-v4/github/action.yaml.old` is removed to honor `main`'s deletion and the no-`.old` policy. The manifest retains its original checksum and records that no current file remains. Its contents are still available from the recorded Git baseline.

`archive.test.ts` reads the archived files from Git commit `27eac78d3bab6c304951cea776af92dc5ebce14b`, before their removal. It needs that commit in local history. It neither checks out nor executes archived code. It verifies retained bytes and reconstructs baseline checksums using only the declared exceptions. The reuse map points to the actual CLI and package tests; archived-only launcher/signal and compiler-failure cases are not counted as active coverage.

### CI and Docker checks

Only `.github/workflows/ci.yml` is active. It runs the [Tempel-based quality checks](./quality.md), active tests, the documentation build, and the distribution build with pinned setup actions, read-only repository permissions, and no secret inputs or persisted checkout credentials. It validates explicit commit ranges and supports PRs targeting any branch, while pushes remain limited to `main`. Production review, release, and documentation-publication workflows remain parked.

`scaffold-delivery.test.ts` checks the Docker build-context allowlist, copied files, Git/CA prerequisites, active prompts, pinned image definitions, unprivileged status entrypoint, and restricted CI definition. These static checks do not build an image, prove container isolation, or establish a successful GitHub Actions run. The separately opt-in `containers/acceptance.fixture.mjs` runs synthetic SDK/MCP endpoints and the packaged CLI inside a restricted container; the fixture itself stays outside the production context/image.

## Next implementation decisions

The [shared conversation contract and Pi Durable integration record](./design/runtime-contracts.md) extend #241 through #277. #243 now implements `ModelConversation` behind `ConversationRunner`; `PiDurableConversation` still fails explicitly. Application and review-engine dependencies use that interface, and their local direct-SDK composition is implemented. The proposed durable executor would checkpoint custom phases that call the existing native drivers and tool dispatcher, not introduce another provider driver or a competing agent loop. The standalone experiment and its dependencies have been removed. Production runtime selection, Effect ownership policy, and #255's native-driver scope remain unchanged; durable execution is not activated.

Use the [existing task plan](https://github.com/dragoscirjan/redline/issues/234#issuecomment-7054237458) to resolve native SDK families/versions, cross-family binding/error semantics, complete review-stage budgets, and remaining configuration/output migration before implementing dependent bodies. The owner-approved warmup-stop successor is a service-level gate consumed by the active local-review CLI. Further adapters still require authoritative behavior and regression tests in bounded TDD slices.

Full #234 acceptance also needs actual mixed-SDK loopback proof, real model/tool cancellation, parity/quality evaluation with agreed thresholds, RPC migration and staged forge/editor integration evidence. The remaining prototypes are for architectural review, not delivered adapters. It does not authorize those implementations, new dependencies, automatic publication, merging or release merely because structural checks pass.
