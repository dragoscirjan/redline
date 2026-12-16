# Validating {{PROJECT_NAME}}

Checks and reporting rules before pushing or delivering work.

## Required checks

Run the project's verification suite before pushing:

<!-- REPLACE: Insert the project's verified pre-push validation command, for example `mise run validate` or `pnpm test`, in a fenced bash block. -->

For every change, also verify:

- `git diff --check` and `git status` confirm clean scope, no unrelated edits, and no stray files.
- Affected docs, relative links, commands, and examples match implemented behavior.
- Changed-behavior tests pass without weakening existing assertions or thresholds.

## Limitations

<!-- REPLACE: List known unverified areas, required external tools, or checks that cannot run locally. Remove this section if none apply. -->

## Delivery report

Summarize before pushing or opening a PR:

- **Changed files** and their scope.
- **Checks passed**, **checks failed**, and **checks not run** with the exact reason.
- **Remaining risks or gaps.**

Never report an unexecuted check as passed, and never treat a passing build as proof of live usability or runtime behavior.
