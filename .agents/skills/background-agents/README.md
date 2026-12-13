# background-agents

Compact, parent-owned background delegation with durable task state, exclusive writers, and fresh-context handoffs.

Requires asynchronous child execution, completion delivery, correlated parent-worker controls, confirmed stopping, durable task storage, and parent-controlled recovery. There are no instruction-skill dependencies. Invoke it explicitly; installation grants no execution authority.

## Usage

```text
Use background-agents for this authorized task. Keep the parent available, assign bounded workers, and return evidence-backed handoffs.
```

## Origin

Condensed from the [original workflow at revision 059fa8a](https://github.com/dragoscirjan/ai/tree/059fa8aff1d334f1bbd625b32a3e7ea8d5688fe1/.agents/skills/utility/background-agents) for [issue #114](https://github.com/dragoscirjan/ai/issues/114). Its failure cases share one parent-decision rule, and its validation instructions stay in the main file.

## Install

From the target project, with Node.js 22.20 or newer, Git, and npm available, select a published revision containing this skill:

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/utility/background-agents" --skill background-agents
```
