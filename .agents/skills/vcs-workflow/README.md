# vcs-workflow

Standardize Git, Git-backed Jujutsu, and Mercurial operations with Conventional Commits, issue-linked task refs, shared-history protection, release-tag integrity, and explicit PR merge consent.

The skill is independent and requires the selected VCS CLI. Its four backend references are supporting documents, not separate skills. Task planning, workspace setup, and publication authority remain with the project. Users and projects choose their own validation policy and enforcement; the skill configures neither hooks nor CI.

## Usage

Example request to an agent with the skill installed:

```text
Use vcs-workflow to inspect the prepared change for issue 123. Check the task ref, commit message, outgoing scope, and backend-specific risks. Do not commit, publish, or merge.
```

## Install

Run from the target project with Node.js 22.20 or newer, Git, and npm available. Replace `ref` with a published tag or commit that contains this skill.

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/utility/vcs-workflow" --skill vcs-workflow
```

## Origin

Locally authored from [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), [SemVer 2.0.0](https://semver.org/spec/v2.0.0.html), and the official VCS documentation cited in its references.

Research compared [ECC's Git workflow](https://github.com/affaan-m/ECC/blob/4adeee6732a12d1540f49a4d50a38ce8c97f9a53/skills/git-workflow/SKILL.md), [Superpowers' branch completion](https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/skills/finishing-a-development-branch/SKILL.md), [Matt Pocock's Git guardrails](https://github.com/mattpocock/skills/blob/7dd7987c1ed67ba8703b93955830fc755546ec21/skills/misc/git-guardrails-claude-code/SKILL.md), and [Cursor's review-and-ship workflow](https://github.com/cursor/plugins/blob/67f6abcbeaa4b549c30f7fd7074424b3f747dcab/cursor-team-kit/skills/review-and-ship/SKILL.md). The shared-history, focused-change, and explicit-integration safeguards informed this workflow.
