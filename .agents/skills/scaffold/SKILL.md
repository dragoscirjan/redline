---
name: scaffold
disable-model-invocation: true
description: "Create source skeletons for an approved feature, validate their structure, and stop before implementing behavior."
metadata:
  author: dragoscirjan
  version: "1.0"
  opencode/slash: "true"
---

# Scaffold

Write real, explicitly unfinished source skeletons on disk, not a chat-only plan. Stop before implementing behavior.

## 1. Lock down the structure

Inspect existing code, tests, contracts, and build config. Confirm the feature boundary, working entrypoints to preserve, and the minimal justified files, types, signatures, and dependencies.

Ask about unresolved data models, authorization, external contracts, or missing language choices before inventing types. Continue only once the file-level scope is agreed.

## 2. Verify branch and workspace

Work on a dedicated task branch or bookmark in the current checkout or an approved separate worktree, never on the default branch. Check working-tree status first so planned scaffold paths never overwrite unrelated work.

## 3. Write fail-fast skeletons

- Create only the smallest justified files matching project naming, layout, and type conventions.
- Add agreed types, interfaces, declarations, and signatures. Leave abstract or interface declarations bodyless.
- In every unimplemented callable body, leave a short comment naming its responsibility and a language-native **fail-fast placeholder** such as a not-implemented exception or panic. Never write fake success values, mock data, empty no-op bodies, or module-load crashes that break unrelated imports.
- Keep existing working code and production entrypoints untouched. If the skeleton cannot coexist safely, stop for revised scope instead of stubbing working code or wiring production to unfinished callables.

## 4. Validate structure and stop

Run existing syntax, type, or contract checks without weakening tests or asserting unfinished behavior works. When adding new contract test files, co-locate them beside the scaffolded source files whenever the language and project allow it. Inspect the diff to verify every unimplemented callable fails explicitly and no production wiring reaches it.

Report changed files, branch, working directory, checks with pre-existing versus placeholder failures separated, and remaining decisions. Stop at the skeleton; implementing behavior requires a separate instruction.
