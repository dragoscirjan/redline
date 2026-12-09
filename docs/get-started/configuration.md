---
prev:
  text: Install Redline
  link: /get-started/
next:
  text: Run your first review
  link: /get-started/first-review
---

# Connect a model

Create one private configuration for the [Redline installation](./index.md).
You need an approved OpenAI Chat Completions endpoint, a model ID at that endpoint,
and a credential for that service. Native Responses and compatible Chat endpoints
are alternatives in [Models and budgets](../guides/models-and-budgets.md).

::: warning Approve access first
A review exports captured source to the selected model and can incur charges.
Choose an endpoint permitted to receive that source. Bare local execution is
unsandboxed. Additional MCP tools can access commands, files and networks under
their host permissions. This example connects no external MCPs. Never select
publication credentials for models or tools.
:::

## Save private configuration

Create private configuration and output parents outside the canonical repository
you will review:

```sh
mkdir -p -m 700 "$HOME/.config/redline" "$HOME/.local/state/redline/reviews"
```

Save the following complete example as `$HOME/.config/redline/redline.json`.
Replace `YOUR_MODEL_ID` with your selected Chat model ID. Confirm that the model
supports function tools and high reasoning effort before declaring these
capabilities. If not, choose supported controls as described in
[Models and budgets](../guides/models-and-budgets.md). A capability declaration
is not a provider probe or a promise of compatibility.

```json
{
  "bindings": [
    {
      "id": "local-review",
      "driver": "openai",
      "protocol": "openai-chat-completions",
      "provider": "openai",
      "baseURL": "https://api.openai.com/v1",
      "model": "YOUR_MODEL_ID",
      "credential": { "kind": "api-key", "reference": "REDLINE_MODEL_KEY" },
      "capabilities": {
        "tools": true,
        "strictJson": false,
        "temperature": false,
        "reasoningEfforts": ["high"],
        "reasoningSummaries": []
      },
      "controls": { "reasoning": { "effort": "high" } }
    }
  ],
  "roles": { "warmup": "local-review", "review": "local-review" }
}
```

A binding names the endpoint, model, credentials and supported controls. The
`roles` select which binding runs warmup and file reviews. One binding can fill
both roles. Only `bindings` and `roles` are required at the root; omitted settings
use the [configuration defaults](../reference/configuration.md#defaults).
Redline never forces selected reasoning off to fit a budget.

Keep this file private, for example with `chmod 600` on Unix. Do not commit it to
the reviewed repository. Redline rejects configuration that resolves inside that
repository, including through a symlink.

## Supply only the selected credential

The example references exactly `REDLINE_MODEL_KEY` in the environment. It does
not put the key in JSON or command arguments. In Bash, read it without recording
its value in shell history:

```bash
read -r -s -p "Model API key: " REDLINE_MODEL_KEY
export REDLINE_MODEL_KEY
printf '\n'
```

The key must be nonempty and contain no newline. Do not paste it into a review,
a report, a URL, or a help request. Redline does not use ambient SDK credential
discovery. Setting a different variable such as an undeclared provider default
will not satisfy this reference. A trusted unauthenticated local endpoint can
instead use `"credential": { "kind": "none" }`.

## Know which file will load

Without `--config`, reviews select `~/.config/redline/redline.json`, using `HOME`
on Unix and `USERPROFILE` on Windows. Redline does not search the reviewed
repository, parent directories or `XDG_CONFIG_HOME`. To select another file, use
`--config /absolute/path/to/config.json`. That choice has no fallback if loading
fails. Missing files are not created automatically.

There is no standalone provider-connectivity check. `status --json` does not load
this configuration or test a key. The first review validates the selected file
before capture, model calls or tool connections. A configuration error exits `2`
and names a safe code and field. See [Troubleshooting](../guides/troubleshooting.md)
if this occurs.

## Next

[Run your first review](./first-review.md) on a small change. The default run
allows 20 model calls, 20,000 output tokens and two minutes for all stages.
Review the [budget guide](../guides/models-and-budgets.md) before selecting a
larger target. Raising a limit permits more work and potential cost.
