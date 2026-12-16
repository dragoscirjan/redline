# Architecture documentation for {{PROJECT_NAME}}

Rules for engineering and design docs in `arch/`.

## Audience and ownership

- **Write for developers new to this codebase.** Explain project-specific terms and invariants before using them.
- **Separate fact from proposal.** Label implemented behavior, accepted designs, and open proposals clearly. Design approval is not proof of implementation.
- **Keep one source of truth.** Maintain one canonical explanation per topic and link to it instead of repeating it.
- **Use the shared docs tool.** Follow the documentation tool declared in `AGENTS.md` without adding site setups or migrations unless approved.

## Document contracts

Split docs by responsibility and failure boundary, not one file per source file. Link `arch/index.md` to all active pages once created.

- **HLDs.** Purpose, boundaries, dependencies, state ownership, control and data flow, trust boundaries, failure modes, and resource lifecycle.
- **LLDs.** Modules, public interfaces, inputs and outputs, state transitions, concurrency, retries, cleanup, errors, and links to source and tests.
- **Walkthroughs and diagrams.** Trace a concrete input through real entrypoints, branches, and failures verified against source. Use `archify` or `excalidraw` when available, otherwise Mermaid.
- **Errors and status.** Map error origins, propagation, retryability, exit codes, and observable outcomes directly from source and tests.

## Maintenance

- Follow `document-project`, `asd-ste100-technical`, and `unslop`.
- Update affected pages and diagrams with any architectural change, or explain why none is needed.
- **Do not write tests for documentation.** Verify links, builds, and source accuracy per `VALIDATION.md`, never by writing unit tests for prose.
