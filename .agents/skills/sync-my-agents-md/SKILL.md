---
name: sync-my-agents-md
description: Back up existing project instruction files, copy selected templates, strip uninstalled references, and propose merges from backups.
disable-model-invocation: true
compatibility: Requires Node.js 18 or newer for the bundled cross-platform sync script.
license: MIT
---

# Sync project instructions

Back up existing instruction files, copy clean templates deterministically, strip links to uninstalled files, then merge project-specific rules from the backups.

Managed files: `AGENTS.md`, which is always required, plus optional `CLAUDE.md`, `CONTRIBUTING.md`, `DOCUMENTATION.md`, `ARCHITECTURE.md`, and `VALIDATION.md`.

1. **Inspect what exists.** Resolve `<skill-dir>` to this skill's directory and run the read-only probe:

   ```sh
   node "<skill-dir>/scripts/sync-templates.mjs" --target "<project-root>"
   ```

2. **Confirm selection and deletions.** Show which managed files exist and whether Claude Code was detected. Ask the user which optional files to install alongside `AGENTS.md`. There is no middle way: every existing managed file the user does not select will be backed up and deleted. Confirm the exact install-and-delete list before mutating anything.

3. **Back up and copy templates.** Run the bundled script with the confirmed selection:

   ```sh
   node "<skill-dir>/scripts/sync-templates.mjs" \
     --target "<project-root>" \
     --apply \
     --select AGENTS.md,CONTRIBUTING.md,VALIDATION.md \
     --delete-unselected
   ```

   This adds `.sync-agents-backup/` to `.gitignore`, copies every pre-existing managed file into `.sync-agents-backup/<timestamp>/`, writes the selected `templates/*.template.md` verbatim, and deletes unselected old files.

4. **Strip uninstalled references.** Using the script's `uninstalled` list, remove routes and bullets dedicated to uninstalled files, and remove only the cross-reference clause when an uninstalled file is mentioned inside a rule that still applies so independent instructions stay intact. Leave no dangling filename mentions behind. If any existing managed files were deleted, also check other project docs such as `README.md` for broken inbound links and include proposed link fixes in Step 5.

5. **Merge from backups and fill facts.** Inspect the repository read-only. If `backupDir` is present, diff `.sync-agents-backup/<timestamp>/` against the new files; if `backupDir` is `null`, skip the backup diff and fill placeholders from repository evidence directly. Propose exact edits to:
   - Replace `{{PROJECT_NAME}}` and every `<!-- REPLACE: ... -->` marker with verified repository facts, and drop unused markers.
   - Carry over real project-specific rules, commands, and custom conventions from the backups without reintroducing stale boilerplate.
   - Fix any broken inbound links to deleted files found in Step 4.
   - Ask about unresolved choices, show the exact diff, and apply only approved edits. If the user aborts after Step 3, offer to restore the full pre-run state: restore files from `backupDir` if present, delete newly created files listed in `created`, and revert the `.gitignore` edit if `gitignoreUpdated` is true, removing `.gitignore` if `gitignoreCreated` is true.

6. **Finish and verify.** Confirm no `{{...}}` placeholders, `<!-- REPLACE: ... -->` comments, or references to uninstalled files remain. If `backupDir` is present, ask whether to remove `.sync-agents-backup/<timestamp>/` or keep it ignored under `.sync-agents-backup/`. Report changed files, deleted files, and the backup path if created.

This skill updates instruction files only; it never installs skills, runs setup, commits, or merges.
