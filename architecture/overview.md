---
docId: O01
verified: "95b4c2d30a4f1211aff79074358dda4201be4960"
status: implemented
---

# Local Git review

Redline captures selected local Git changes, asks a configured model to inspect eligible files, validates the model's evidence, and saves JSON and Markdown. It does not ingest a pull request in this runtime.

![Local review responsibilities and handoffs](/diagrams/local-review.svg)

The diagram groups cooperating modules. It is not a process-isolation diagram: bare local execution is unsandboxed. Configured tools can access files, networks or commands with their own permissions.

## Execution order

1. The launcher selects Node or Bun. The CLI parses the request and loads trusted configuration outside the reviewed repository.
2. Application composition creates the driver, tool client, budget, engine and writer. Capture exports immutable Git inputs and a file manifest.
3. Configured MCP connections open once for the review. Warmup runs a diagnostic model/tool conversation and checks its observed results.
4. If the gate permits review, the application offers captured-source/configured tools. The engine reviews eligible files at configured concurrency.
5. The engine validates candidate findings against the captured diff and source. It records omitted files rather than treating missing evidence as clean.
6. The writer revalidates the aggregate, redacts selected credentials, writes authoritative JSON, renders Markdown and creates provenance. The CLI displays the validated projection.

[Follow a concrete run](./walkthroughs/committed.md), or inspect [application ownership](./hld/application.md).

## Important distinctions

- Warmup is diagnostics, not training. Optional index preparation or reuse can happen through explicitly configured MCP operations inside it.
- Static import discovery selects related source to inspect. Neither a graph result nor a valid citation proves an execution relationship.
- A completed review can contain findings. [File outcomes, coverage, verdict and CLI exit](./reference/statuses.md) are separate results.
- Source validation checks evidence and coordinates, not whether the model found every defect.

## Implemented and unavailable

The local application supports Git capture, shared MCP/captured-source tools and native OpenAI Chat Completions/Responses. It does not activate PR ingestion, publication, RPC, other native SDK families, result-cache reuse, independent verification or Pi Durable.

Some unfinished services are constructed or declared. Their existence is not proof that the active execution path calls them.

## Source and checks

- [`src/application/composition.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/composition.ts)
- [`src/application/local-review.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/local-review.integration.test.ts)
