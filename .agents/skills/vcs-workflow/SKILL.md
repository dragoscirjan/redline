---
name: vcs-workflow
description: "Apply Conventional Commits, issue-linked task refs, shared-history safeguards, and PR merge consent when committing or synchronizing Git, Jujutsu, or Mercurial changes."
compatibility: Requires the selected Git, Git-backed Jujutsu, or Mercurial CLI.
metadata:
  author: dragoscirjan
  version: "1.0"
---

# Version-control workflow

Standardize branch naming, commit messages, history safety, and merge consent for Git, Jujutsu, and Mercurial.

## 1. Select the backend

Check Jujutsu colocation through its CLI rather than directory names, and read the matching reference before running commands:

| Working-copy context                                           | Required reference                       |
| -------------------------------------------------------------- | ---------------------------------------- |
| Git without a colocated Jujutsu workspace                      | [Git](references/git.md)                 |
| Colocated Git and Jujutsu, with either tool selected as writer | [Jujutsu with Git](references/jj+git.md) |
| Non-colocated, Git-backed Jujutsu                              | [Jujutsu](references/jj.md)              |
| Mercurial                                                      | [Mercurial](references/mercurial.md)     |

Stop on missing tools, unsupported backends, or conflicting project rules. Never initialize, convert, install, or reconfigure VCS tools without approval.

## 2. Name the task ref

Use `<type>/<issue-id>-<slug>` after any repo-mandated prefix, such as `feat/123-add-auth`, `fix/PROJ-456-reject-empty-input`, or `change/chore/123-update-tooling`.

- Require a real issue ID and short lowercase hyphenated slug; ask rather than inventing an ID.
- Use Git branches and Jujutsu or Mercurial bookmarks, or Mercurial named branches when explicit project policy requires them. Reuse a ref only for verified same-task continuation, and never auto-rename conflicting refs.
- Keep breaking-change markers in commit messages, not branch prefixes.

## 3. Write Conventional Commits

Format every finalized commit, authored merge, or squash title per [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

Use project types and scopes, or `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`. Add required issue footers such as `Refs: #123`. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer explaining impact and migration. Leave imported history intact.

Under [SemVer 2.0.0](https://semver.org/spec/v2.0.0.html), for stable public APIs `fix` maps to PATCH, `feat` to MINOR, and breaking changes to MAJOR without authorizing a release; follow project policy for `0.y.z`. Published full-version release tags are immutable and must target the exact approved revision.

## 4. Protect diffs and shared history

- Inspect the full candidate diff, including deletions and binary or generated files, and select only task-owned changes. Stop if unrelated work cannot be separated.
- Keep secrets out of committed files and metadata. If a secret is recorded, stop publication and report without echoing it.
- Keep routine local commits on your task branch focused and low-ceremony, grouping related code, tests, and docs.
- Preserve shared or published history by default; compensate published mistakes with new commits. Never force-push or rewrite published history without explicit replacement approval, and record exact affected revisions before any approved rewrite.
- Stop on unexpected divergence, rejected pushes, or unclear conflicts; diagnose before merging or rebasing.

## 5. Never merge without consent

Never merge a PR or enable auto-merge without explicit prior owner consent naming the PR and target. Passing checks, review approval, or an open PR is not merge consent. Renew consent if head, target, or merge method changes.

Report VCS, issue ID, task ref, base, absolute working directory, affected revisions, and actual state distinguishing committed, pushed, and merged.
