# User documentation for {{PROJECT_NAME}}

Rules for user-facing docs in `docs/`. Keep internal architecture and design decisions in `ARCHITECTURE.md` under `arch/`.

## Commands

<!-- REPLACE: List the docs config path and verified build and check commands for the documentation tool declared in AGENTS.md. -->

## Audience

- **Write for users, not implementers.** Focus on tasks, prerequisites, commands, expected results, and recovery. Keep internal architecture and release mechanics out of first-use guides.
- **Organize by user task.** Structure pages around tutorials, how-to guides, and lookup references rather than source directory layout.
- **Separate implemented from planned.** Never present proposals or unreleased features as available.

## Structure

<!-- REPLACE: Map the actual `docs/` sections and key pages, for example `docs/index.md`, `docs/get-started/`, `docs/guides/`, and `docs/reference/`. Update this map when pages are added, moved, or removed. -->

## Writing and maintenance

- Follow `document-project`, `asd-ste100-technical`, and `unslop`.
- Update affected guides, references, examples, and navigation in the same change as any user-visible change, or state why no update is needed.
- Preserve incoming URLs and anchors when moving pages, and rebuild generated site output instead of editing it by hand.
- **Do not write tests for documentation.** Verify docs with the site build, link checks, and walkthroughs per `VALIDATION.md`, never by writing unit tests for prose. A passing build does not prove usability.
