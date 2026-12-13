---
docId: H03
verified: "e26781a1a31ca28a94f014f2df3b4ec2897b567e"
status: implemented
---

# Tools, context and warmup

Provider-identity changes describe the unreleased #317 working tree on baseline
`e26781a1a31ca28a94f014f2df3b4ec2897b567e`. Pinned links below are historical
source evidence, not proof that the baseline already implements #317.

Redline has two tool routes: configured MCP operations and local read-only captured-source operations. MCP means Model Context Protocol, the wire protocol used to discover and call configured tools.

## Preparation order

1. Composition connects configured servers and retains sessions for the application scope.
2. Warmup discovers relevant/required tool catalogs and offers diagnostic operations to a model.
3. Selected indexing can probe, prepare or reuse provider-owned state, then query it. Observations must match the capture identity.
4. Composition consumes the warmup gate and required MCP readiness.
5. Static captured-head import discovery supplies bounded related spans. If unblocked, `reviewTools` exposes configured tools and captured-source reads for file conversations.

Provider names and diagnostic labels are configured identities, not a closed
vendor list. The existing trusted call/result-schema mechanism applies to every
name without a provider adapter or registry. Indexing is disabled by default;
reviews with no MCP retain captured-source tools. Existing cgc/GitNexus
configurations and saved version-1 warmup reports need no migration.

Warmup does not train a model, install tools, substitute index providers or establish exhaustive caller coverage. Failed optional component probes warn. Invalid/failed model diagnostics, required MCP failure or required indexing failure block review.

## Authority and limitations

Tool names, schemas and results are validated. Permission comes from trusted configuration, not discovery metadata. A graph/query match selects source to inspect; captured bytes remain the evidence.

`staticHeadContext` finds bounded literal imports in JavaScript/TypeScript-like files. It is not a complete call graph. Selected MCP indexing can work through warmup even though `CodeContextProvider.prepare` and `.resolve` are unimplemented and not the active path.

See [tool lifecycle](../lld/tools.md), [warmup/indexing](../lld/warmup.md), [prompt context](../reference/prompts.md) and [review execution](./review.md).

## Source and checks

- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/application/warmup.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup.ts)
- [`src/review/head-context.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/review/head-context.ts)
- [`src/code-context/provider.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/code-context/provider.ts)
- [`src/application/warmup.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/warmup.integration.test.ts)
