# Contributing to {{PROJECT_NAME}}

Coding, design, testing, and review rules for this repository. Follow `AGENTS.md` for branch, merge, and safety policy.

## Workflow

1. Clarify ambiguous requirements and confirm the issue or scope before coding.
2. Start on a dedicated task branch or worktree per `AGENTS.md`.
3. Implement using `coding-with-rules` for affected languages, `tdd` when building test-first, and `debloat` to keep the design simple.
4. Update affected user docs under `DOCUMENTATION.md` and engineering docs under `ARCHITECTURE.md` in the same change, or explain why none are needed.
5. Self-review the diff with `code-review`.
6. Run the required checks in `VALIDATION.md` before opening a PR.

## Commands

<!-- REPLACE: List verified local dev and test commands using the stack and tooling declared in AGENTS.md. -->

## Implementation and reuse

- **Earn every line.** Be deliberately lazy about writing new code. Before adding code, an option, or an abstraction, verify it adds real value to the project right now; if not, leave it out.
- **Reuse first.** Prefer adequate existing project code, platform features, and maintained modules over custom replacements. Keep solutions simple and proportional to risk.
- **Check licenses before adopting third-party code.** Follow the project root's `PERMITED_LICENSES.md` or an approved fallback list. Confirm license terms cover intended use and distribution, and preserve required notices. License eligibility does not authorize installing a dependency.
- **Keep tests behavioral and co-located.** Test observable behavior at public **seams**, and place test files beside the source files they test whenever the language and project allow it. Never weaken, skip, or delete failing tests to get a pass.
- **Protect configuration and secrets.** Reject unknown config keys where supported, keep private config outside the repository, and never pass credentials in CLI arguments or read secret files for documentation.
