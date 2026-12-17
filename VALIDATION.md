# Validating Redline

## Required checks

Read before validating, committing, pushing, or publishing. Work from the approved repository root. Follow `CONTRIBUTING.md` for locked tools/dependencies, test isolation, opt-in, and approval rules.

Before pushing, run:

```bash
mise run validate
```

For every change, review the complete diff/status, preserve unrelated work, check scope, and run `git diff --check` and `git status`. Check affected docs, links, Markdown headings/references, examples, and commands against implemented behavior. Report results as required under Completion.

For code or behavior changes, run affected changed-behavior tests without weakening existing assertions or thresholds.

## Completion

Report changed paths, separate user- and engineering-documentation impact, each check as passed/failed/not run/unsupported, failures, unrun reasons, risks, and remaining owner actions.

Unexecuted checks have not passed. Distinguish static inspection, deterministic mocks, replay, live behavior, installed-artifact checks, and actual editor/forge use; also distinguish site builds, executed examples, agent walkthroughs, and actual user testing. None substitutes for another.

Blocked required checks/docs require a reported gap and explicit owner decision before claiming completion. Do not replace missing gates with no-ops.
