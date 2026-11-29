# sync-my-agents-md

Generate instructions for a new project or update an existing instruction set from maintained templates. Only AGENTS.md is mandatory. Review exact proposed changes before approving edits.

Locally authored in dragoscirjan/ai. No required skills or template engine.

## Usage

Example request to an agent with the skill installed:

```text
Use sync-my-agents-md to generate or update this project's instructions from its evidence and your bundled templates. Show exact proposed changes before editing.
```

## Install

Run from the target project with Node.js 22.20 or newer, Git, and npm available. Replace the value of `ref` with a published tag or commit that contains this skill.

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/agentic-work/sync-my-agents-md" --skill sync-my-agents-md
```
