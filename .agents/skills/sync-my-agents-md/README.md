# sync-my-agents-md

Generate instructions for a new project or update an existing instruction set from maintained templates. Only AGENTS.md is mandatory. Account for existing and approved simplicity/reuse, installed-skill selection, and orchestration policy. Preserve the predefined baseline; propose extra instructions only for evidenced gaps and obtain exact-diff approval. Use one confirmed documentation platform for user and architecture documentation, asking when unresolved. Create optional pointer-only adapters only when their use is confirmed or evidenced.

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
