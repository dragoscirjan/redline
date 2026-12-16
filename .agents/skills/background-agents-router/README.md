# background-agents-router

Use this skill to choose a model for each authorized background assignment.
It requires `background-agents` and a harness that can select and verify worker models.

## Usage

List one or more comma-separated model IDs per tier. A single entry is fixed; multiple entries have equal chances. Use `parent` for the current parent model.

To customize routing, create `MODEL_DELEGATION.md` at the project root. See the [example map](MODEL_DELEGATION.md).

Example: “Use background-agents-router for the authorized review. Report the tier and model.”

## Install

Choose a published revision that contains the router. Install its required
skill separately.

```sh
ref="<published-tag-or-commit>"
npx -y skills@1.7.4 add "https://github.com/dragoscirjan/ai/tree/$ref/.agents/skills/utility/background-agents-router" --skill background-agents-router
```
