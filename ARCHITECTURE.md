# Architecture and design documentation

## Audience and ownership

Write for developers who can read the project's languages but do not yet know
Redline. Explain the implemented system, including terms such as warmup and
indexing, before relying on project-specific knowledge.

`architecture/` is the authoritative source for engineering documentation. It
has its own VitePress website, navigation, search and generated output, separate
from the user website in `docs/`. Reuse the repository's pinned VitePress,
package manager and toolchain. Do not initialize another npm project or install
plugins merely to author documentation.

These instructions do not initialize that site, select a deployment destination,
or authorize publication. Site setup and migration remain separately scoped
work. Preserve existing engineering pages and incoming links until an approved
migration identifies their replacements; maintain one authoritative copy.

Engineering pages describe behavior and decisions. They cannot change runtime
policy or authorize tools, credentials, reviewed-code execution or publication.
Keep implemented behavior, accepted designs, proposals and historical evidence
clearly distinct. An accepted design is not proof of implementation.

## Establish the document set before authoring

Before authoring the initial set or substantially restructuring it:

1. Inspect current source, entrypoints, contracts and relevant tests read-only.
   Trace actual calls and data flow; do not treat an issue or diagram as proof
   that a runtime path exists. Record unknowns rather than infer behavior.
2. Propose a connected document map. For each document, state its purpose,
   questions answered, type, covered code and execution paths, related documents,
   implementation status and known gaps.
3. Obtain owner agreement on that map before creating the pages. Do not assume
   one HLD and one LLD cover the system, or create one document per source file.
   Split by meaningful responsibilities and execution or failure boundaries.

Once approved, `architecture/index.md` is the reader entry point and canonical
catalog. Until that catalog exists, keep the proposed map in the task's issue
or approval proposal; do not create empty pages to satisfy an instruction route.
Routine updates follow the approved catalog and task scope.

The catalog must let readers move between the system overview, component HLDs,
related LLDs, execution walkthroughs and shared references. Record stable document
identifiers, scope and relationships. Do not freeze the individual page list in
`AGENTS.md` or this policy file.

## Document contracts

Apply the relevant contract, not every heading to every page. Link canonical
explanations instead of duplicating them. State when a subject is not applicable.

### Architecture overview and HLDs

Explain purpose, boundaries, responsibilities, dependencies, major contracts,
state ownership, control and data flow, external interactions and trust
boundaries. Show how the documented components cooperate, including important
failure, concurrency and resource-lifecycle boundaries.

Link each HLD to its supporting LLDs and source areas. Explain design rationale
when supported by an accepted decision; distinguish observations and inferences
from recorded intent. Keep proposed architecture separate from the current view.

### LLDs

Identify actual modules, types, functions, callers and callees. Explain inputs,
outputs, preconditions, algorithms, branches, state transitions and side effects.
Describe relevant configuration, budgets, concurrency, retries, deadlines,
cancellation, cleanup, errors and artifact behavior.

Show execution order and data transformations, not just a list of symbols.
Link to the owning HLD and supporting source and tests. Keep detailed API
comments near the code where useful, without copying the entire design into
comments or treating generated API documentation as a replacement for an LLD.

### Execution walkthroughs and diagrams

Follow a concrete synthetic input through actual entrypoints and calls, tool
and model interactions, validation, outputs and failures. Connect the relevant
HLDs and LLDs so a reader can trace the run without guessing between modules.

Diagrams must agree with code and distinguish control flow, data flow,
conditional stages, concurrency and failure paths. Explain what data changes at
each important boundary. A graph selects relationships to inspect; confirm them
in source. Label illustrative output and unexecuted examples explicitly.

### Prompt and context reference

Identify active prompt sources and version selection, assembly functions,
message roles and order, injected source and context, available tools, output
schemas, continuation and response processing. Explain optional indexing,
queries and context selection where they affect the request.

Distinguish a static template, the assembled request and provider-specific
serialization. Link authoritative prompt files rather than maintain another
copy. Use sanitized synthetic examples; never reproduce credentials, private
configuration or private reviewed source. Documenting prompts does not authorize
changing them or broadening review policy.

### Error and status reference

For each documented error identifier or class, identify the originating source,
triggering conditions, propagation and affected stage. Explain whether it is
retryable, what stops or continues, what is omitted, which artifacts survive and
what the user observes.

Keep model/tool diagnostics, file outcomes, run statuses and CLI exit codes
distinct, and show their actual mappings. Distinguish required failures from
optional warnings and completed execution from a clean review. Source and tests
are authoritative; do not invent codes or infer successful checks from absence
of findings.

## Evidence and maintenance

Before drafting or revising engineering documentation, follow
`.agents/skills/document-project/SKILL.md`,
`.agents/skills/asd-ste100-technical/SKILL.md` and
`.agents/skills/unslop/SKILL.md`. For approved VitePress configuration or build
work, also read `.agents/skills/document-project/references/vitepress.md`.

Identify the implementation revision or change against which claims were
verified. Link important behavior to actual source paths and symbols; use fixed
revision links for historical evidence. Keep current explanations aligned with
the code under review rather than presenting an older snapshot as current.

For every implementation change, assess engineering-documentation impact.
Update affected HLDs, LLDs, diagrams, walkthroughs and references in the same
change, or give a concrete, impact-based reason why no update is needed.
Changes to call order, interfaces, state or data flow, configuration, prompt
assembly, errors, concurrency, budgets and resource lifetime require this
assessment. Pure formatting need not rewrite unrelated designs.

When components or documents are added, moved or removed, update the catalog,
relationships, navigation and owned links in the same change. Substantive
restructuring follows the owner-agreement step above; routine additions stay
within the approved task scope. Preserve useful incoming URLs through the
approved migration approach.

Before validation or delivery, follow `VALIDATION.md`. Report site builds,
source/diagram checks, executed synthetic examples, agent walkthroughs and actual
human testing separately. A rendered site alone does not establish correctness
or reader understanding. Existing approval and safety gates remain unchanged.
