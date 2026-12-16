# instruction-maintenance

Audit broken, conflicting, or stale project instructions, routing metadata, dependencies, and active skills. Propose exact changes for human approval before editing.

## Usage

Example request to an agent with the skill installed:

```text
Use instruction-maintenance to audit these instruction routes and propose exact necessary changes. Do not edit instructions before approval.
```

## Install

Run from the target project with Node.js 22.20 or newer, Git, and npm available. Replace the value of `ref` with a published tag or commit that contains this skill.

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/agentic-work/instruction-maintenance" --skill instruction-maintenance
```
