---
name: vcs-workflow
description: "Apply Conventional Commits, issue-linked task refs, shared-history safeguards, and PR merge consent when committing or synchronizing Git, Jujutsu, or Mercurial changes."
compatibility: Requires the selected Git, Git-backed Jujutsu, or Mercurial CLI.
metadata:
  author: dragoscirjan
  version: "1.0"
---

# Version-control workflow

Standardize established tasks' VCS operations using agreed context and permissions. This skill grants no write or publication authority. Task planning, issue creation, working-location setup, and publication decisions remain outside scope. Validation policy and enforcement belong to the user or project.

## 1. Establish the operation

Read project instructions and VCS configuration.

Select the VCS explicitly. Check Jujutsu colocation through its CLI, not directory names. Read the matching reference before operations:

| Working-copy context                                           | Required reference                       |
| -------------------------------------------------------------- | ---------------------------------------- |
| Git without a colocated Jujutsu workspace                      | [Git](references/git.md)                 |
| Colocated Git and Jujutsu, with either tool selected as writer | [Jujutsu with Git](references/jj+git.md) |
| Non-colocated, Git-backed Jujutsu                              | [Jujutsu](references/jj.md)              |
| Mercurial                                                      | [Mercurial](references/mercurial.md)     |

Verify version-dependent flags with installed help. Stop for missing tools, unsupported backends, conflicting project rules, uncertain ownership, or unresolved inputs. Do not initialize, convert, install, or reconfigure tools.

Require established backend, task context, ownership, and operation scope before proceeding.

## 2. Name the task ref

Require `<type>/<issue-id>-<slug>` after repository-mandated prefixes. Illustrative examples:

- `feat/123-add-auth`
- `fix/PROJ-456-reject-empty-input`
- `change/chore/123-update-tooling` when the repository requires `change/`.

Require real issue IDs and short lowercase hyphenated slugs. Use `123` from GitHub's `#123`; retain tracker keys such as `PROJ-456`. Validate full refs with the backend. Missing IDs block new refs; ask, never invent.

Use Git branches and Jujutsu or Mercurial bookmarks. Resolve explicitly required Mercurial named-branch exceptions before creation. Reuse refs only for verified same-task continuation. Conflicting names or nonconforming refs require owner decisions, not automatic renaming.

The prefix describes the task; commit types may differ. Put breaking-change markers in messages, not ref prefixes.

Before modification, require a conforming ref identifying this task. Read-only inspection may report missing or nonconforming refs.

## 3. Use Conventional Commits

Author every deliberate commit message using [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

Follow project types and scopes; otherwise use `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, and `revert`. Use lowercase types and specific descriptions. Explain unclear rationale or compatibility impact in bodies. Add required issue footers like `Refs: #123`.

Mark incompatible public-interface changes with `!` before the colon or a `BREAKING CHANGE:` footer. Explain impact and migration; honor stricter project requirements for both markers.

Cover authored merge and compensating commits, finalized Jujutsu changes, and squash titles becoming commit messages. Preserve imported history rather than retrofitting others' messages. Automatic Jujutsu snapshots and empty working changes are not finalized commits.

[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) defines release numbers, not commit or branch prefixes. For stable public APIs, `fix` maps to PATCH, `feat` to MINOR, and breaking changes of any type to MAJOR. Other types imply no bump. Follow project policy for `0.y.z`, prereleases, and additional mappings. Classification authorizes no version edit, tag, or release.

Published full-version release tags are immutable. For authorized release tagging, target the exact approved, reviewed revision; do not assume current HEAD matches it. Move major-version or channel aliases only under explicit project policy and authorization. Keep package, container, integration, and VCS version mappings project-specific; do not infer or synchronize their versions automatically.

Require accurate messages for in-scope, newly authored finalized commits; make any breaking changes explicit.

## 4. Inspect and preserve the change

Preserve existing work and refs. Do not stash, reset, delete, or overwrite unrelated changes unless requested otherwise.

- Inspect the complete candidate diff, including deletions, binary and generated files, and staged or automatically tracked content. Select only task-owned changes; stop if unrelated work cannot be separated.
- Exclude secrets from recorded files and metadata. Check ignore and tracking rules before Jujutsu snapshots; ignores do not untrack content. If a secret was recorded, stop publication and report without repeating it.
- Keep commits focused and independently understandable. Group related code, tests, and documentation; separate unrelated formatting or cleanup.
- Inspect incoming history before integration and the entire outgoing range before publication. Use explicit remotes and refs; avoid broad operations including unrelated work.
- Preserve shared or published history by default; compensate published mistakes with new commits. Rewrite only identified task-owned history within permission; replacing published history requires explicit replacement approval.
- Stop on unexpected divergence, rejected pushes, conflicted refs, or unclear conflict resolution. Diagnose before merging, rebasing, or recovering; force is not a routine retry.
- Before destructive operations or history rewrites, record exact affected revisions and explain recovery limits. Reflogs and operation logs guarantee neither unrecorded-file recovery nor reversal of remote publication.

Require verified candidate, messages, and outgoing scope; state remaining limits.

## 5. Respect the merge boundary and report

Never merge a PR or enable auto-merge without explicit prior owner consent identifying the PR and target. Review approval, passing checks, implementation approval, or an open PR is not consent. Renew consent after head, target, or approved merge-method changes. Preserve Conventional Commit information and breaking-change notes in authored integration messages.

Report VCS, colocation, issue ID, task ref, base, absolute working directory, exact affected revisions, remaining changes, and actual results. Distinguish prepared, committed, published, and merged states. Stop at the authorized boundary; cleanup and release decisions are out of scope.
