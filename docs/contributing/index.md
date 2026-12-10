---
search: false
---

# Contribute to Redline

This section is for people changing Redline, not a prerequisite for using it.
For installation and a first review, use [Get started](../get-started/index.md).

## Start a change

Read the root [AGENTS.md](https://github.com/dragoscirjan/redline/blob/main/AGENTS.md)
and [CONTRIBUTING.md](https://github.com/dragoscirjan/redline/blob/main/CONTRIBUTING.md)
before planning or changing the repository. They own issue approval, task
branches, workspace selection, pinned setup and security decisions. This site
does not grant permission to install tools, execute reviewed code, publish or
remove workspaces.

Use [VALIDATION.md](https://github.com/dragoscirjan/redline/blob/main/VALIDATION.md)
for required checks and delivery evidence. The [quality guide](./quality.md)
explains the configured tools. A passing local check does not establish a live
provider, forge/editor integration or production readiness.

## Understand the implementation

Use the separate [engineering catalog](https://github.com/dragoscirjan/redline/blob/main/architecture/index.md)
and [execution overview](https://github.com/dragoscirjan/redline/blob/main/architecture/overview.md).
From the repository root, `mise run architecture:serve` starts that site on port 5174;
`mise run docs` builds both sites. Hosting is not selected.

Earlier module URLs preserve their anchors as compatibility links. The
[historical architecture page](./architecture.md) retains pinned diagrams and
older evidence. Module APIs are not stable package exports.

For distribution work, the [package and Docker acceptance record](./cli-docker-candidate.md)
retains build/pack instructions and historical deterministic evidence. It does
not supply a current candidate or authorize a release. Track undelivered work
through the [roadmap](./roadmap.md) and its linked design records. Proposed
commands belong in those records, not in runnable user guides.

## Maintain the user website

[DOCUMENTATION.md](https://github.com/dragoscirjan/redline/blob/main/DOCUMENTATION.md)
owns the task map and toolchain. Keep installation, configuration, first review
and results in that order. Keep engineering explanations in `architecture/`,
outside user navigation and local search. Compatibility pages preserve old links without competing with
canonical pages.

The site separates learning steps, task guides and lookup material, following the
useful organization visible in [Task's documentation](https://taskfile.dev/docs/).
[PR-Agent](https://docs.pr-agent.ai/) makes purpose, review output and a starting
action visible early. The earlier
[public Redline site](https://lunaticthinker.me/projects/redline/) showed an
approachable introduction but described a different runtime. Its old commands
are not current examples. [Open Code Review](https://open-codereview.ai/) shows
an install/configure/review sequence; mixing architecture and contributions into
a user guide is not the pattern used here. These are editorial observations,
not provider comparisons or evidence of Redline capabilities.

The colocated navigation tests catch broken first-use links and contributor
search/navigation regressions. They do not measure prose usability. Report site
builds, agent walkthroughs and actual user testing separately.
