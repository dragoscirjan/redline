# sync-my-agents-md

Back up existing project instruction files into a timestamped, gitignored folder, copy selected templates deterministically, delete unselected old files after confirmation, strip uninstalled references, and propose merges from backups. Only AGENTS.md is mandatory.

Locally authored in dragoscirjan/ai. No required skills. Uses a bundled zero-dependency Node.js script for cross-platform backup and template copying.

## Usage

Example request to an agent with the skill installed:

```text
Use sync-my-agents-md to inspect this project's instruction files, confirm which templates to install or delete, back up existing files, copy the selected templates, and propose exact merge edits from the backups.
```

## Install

Run from the target project with Node.js 22.20 or newer, Git, and npm available. Replace the value of `ref` with a published tag or commit that contains this skill.

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/agentic-work/sync-my-agents-md" --skill sync-my-agents-md
```
