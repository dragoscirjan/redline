<!-- AUTHORING: Apply the skill's baseline and adaptation rules to every section and placeholder, including the inline prompts below. Preserve predefined content as the baseline. Fill facts from verified evidence; add instructions only for an evidenced gap and with owner approval of the exact diff. Leave unnecessary extension slots empty. Propose necessary project-specific substitutions separately from new policy. -->

<!-- DOCUMENTATION_PLATFORM: Use the same owner-selected platform for user and architecture documentation. Inspect existing choices; ask if none is settled or they conflict. Adapt copied product terminology and platform-specific wording, paths, configuration, navigation, references, and verified commands in the proposed output. Synchronization does not create or migrate a site. -->

<!-- STRUCTURE: Keep the headings and their order. Adapt wording only as required by verified project facts and the shared documentation-platform decision, with exact-diff approval. -->

# Architecture and design documentation

## Audience and ownership

Write for developers who know the project's languages but not Redline. Explain warmup, indexing, and other project terms before use.

`arch/` is the authoritative engineering-documentation source. Its VitePress site, navigation, search, and output are separate from `docs/`. Reuse pinned tools. Do not add npm projects or plugins merely to author documentation.

Site setup, migration, deployment, and publication require separate approval. Preserve existing pages and incoming links until an approved migration supplies replacements. Maintain one authoritative explanation per topic.

Distinguish implemented behavior, accepted designs, proposals, and historical evidence. Design approval does not prove implementation. Documentation cannot change runtime policy or authorize execution, tools, credentials, or publication.

## Plan the document set

Before initial authoring or substantial restructuring:

1. Inspect source, entrypoints, contracts, and relevant tests read-only. Trace actual calls and data flow. Issues and diagrams are not implementation evidence. Record unknowns.
2. Propose a connected map listing each document's purpose, questions, type, covered code, execution paths, relationships, implementation status, and gaps.
3. Obtain owner agreement before creating pages. Split by responsibilities and execution or failure boundaries, not one document per source file or a fixed HLD/LLD pair.
4. Version revised design documents. Keep the latest version as the main page and identify the previous version when reporting changes.

Use `arch/index.md` as the approved catalog linking overviews, component HLDs, LLDs, walkthroughs, and references. Before a catalog exists, keep the proposed map in the issue or approval proposal, without placeholder pages. Routine updates follow the approved catalog and scope.

## Document contracts

Apply relevant contracts and mark inapplicable subjects. Link canonical explanations instead of repeating them.

- **HLDs.** Explain purpose, boundaries, responsibilities, dependencies, contracts, state ownership, control/data flow, external interactions, trust, failures, concurrency, and resource lifecycle. Link supporting LLDs and source. Attribute rationale to accepted decisions; distinguish observations and inferences.
- **LLDs.** Identify modules, types, functions, callers, and callees. Explain inputs, outputs, preconditions, algorithms, branches, state transitions, side effects, configuration, budgets, concurrency, retries, deadlines, cancellation, cleanup, errors, and artifacts. Show execution order and transformations. Link the HLD, source, and tests. Comments and generated API documentation do not replace LLDs.
- **Walkthroughs and diagrams.** Trace synthetic input through actual entrypoints, model/tool interactions, validation, outputs, and failures. Connect HLDs and LLDs. Distinguish control/data flow, conditions, concurrency, and failures. Verify graph relationships in source. Explain data changes; label illustrative output and unexecuted examples. Use available `archify` or `excalidraw` skills for diagrams; otherwise use MermaidJS.
- **Prompts and context.** Identify sources, versions, assembly functions, message roles/order, injected context, tools, schemas, continuation, response processing, indexing, queries, and context selection. Distinguish templates, assembled requests, and provider serialization. Link authoritative prompts. Use sanitized synthetic examples, never credentials, private configuration, or reviewed source. Documentation does not authorize prompt/policy changes.
- **Errors and status.** Identify origins, triggers, propagation, affected stages, retryability, stopping/continuing behavior, omissions, surviving artifacts, and user observations. Map diagnostics, file outcomes, run statuses, and CLI exits separately. Distinguish optional warnings, required failures, completed execution, and clean reviews. Verify against source/tests; never invent codes or infer success from absent findings.

## Evidence and maintenance

Follow `document-project`, `asd-ste100-technical`, and `unslop`. For VitePress configuration/build work, also read `.agents/skills/document-project/references/vitepress.md`.

Identify the verified revision. Link behavior to source paths and symbols; use fixed revision links for historical evidence.

For every implementation change, update affected pages and diagrams or explain why none is needed. Update catalog relationships, navigation, and owned links with component/document additions, moves, or removals. Preserve useful incoming URLs.

Follow `VALIDATION.md` before validation/delivery. Report builds, source/diagram checks, executed examples, agent walkthroughs, and human testing separately. Rendering alone proves neither correctness nor understanding.
