---
prev:
  text: Install Redline
  link: /get-started/
next:
  text: Run your first review
  link: /get-started/first-review
---

# Connect a model

Create a private configuration for the [Redline installation](./index.md).
You can use a local model without a paid API key. You need an approved endpoint
and an exact model ID already available there. Redline does not install a model
server, download models, or discover model capabilities.

::: warning Approve access first
A review exports captured source to the selected model. Hosted models can incur
charges. Bare local execution is unsandboxed. Additional MCP tools can access
commands, files and networks under their host permissions, even when inference
is local. The examples below connect no external MCPs. Never select publication
credentials for models or tools.
:::

## Initialize private configuration

This workflow requires the next-release source candidate at
[`1bd33e9`](https://github.com/dragoscirjan/redline/commit/1bd33e9eb46d5d937fddac80db114206f86abe9b)
or a later revision containing these commands. That commit adds `init`, `config`,
and the provider/model pickers. The published npm package
`@dragoscirjan/redline@1.2.2` does not provide this workflow.

Keep configuration outside the canonical repository you will review. In an
interactive terminal, run:

```sh
redline init
```

`redline config init` is equivalent. Use the selection menu to choose the LLM
provider first. Local model is the default. Type to filter by provider name or ID,
then use arrow keys and Enter. Matching ignores case and surrounding spaces.
Tool support and the final save use confirmation prompts.

Hosted provider names, API metadata, and default URLs come from a bundled snapshot
generated from the pinned `@earendil-works/pi-ai` development library, not a
manually selected list. The library is not installed with Redline's runtime;
initialization reads only the generated data. The menu includes
all of its API-key/token provider entries, including regional and token-plan
variants. OAuth-only logins are excluded. Use `redline init --help` to see the
current provider IDs.

This is metadata reuse only. It does not replace Redline's model driver or add
new native APIs. Entries whose APIs are not represented by the existing runtime
remain visible but disabled. A catalog entry is not a live-provider compatibility
or authentication guarantee.

Only local setup asks for an endpoint. Hosted setup next offers a searchable
bundled model list. Filter by model name or ID, or select **Enter a custom model
ID** for an unlisted model or private deployment. Local models use a manually
entered installed model ID because the catalog cannot know your server's inventory.

The credential-variable prompt follows model selection. It asks for the name,
not its value. No key is read and no provider is contacted. The bundled list is
known catalog metadata, not a check of models available to your account.
Supplying `--model` bypasses the model picker.
Providers with account-specific URLs ask for the required connection values,
such as an account ID or Azure resource name, rather than a generic hosted URL.
For local models, the suggested endpoint is `http://127.0.0.1:11434/v1`. Use your
server's actual API root, including `/v1` where required, and select whether
authentication is needed. All providers ask about
native tool support and confirmation. Chat compatibility does not imply Responses,
tool calling, reasoning, or reliable structured output. Check your model/server
documentation before declaring support.

Initialization writes `~/.config/redline/redline.json` only after confirmation.
It makes no model calls and does not resolve credential values or start MCPs.
Declining confirmation creates no file. An existing destination produces a
warning and exit `0`, without changing its bytes. This protection applies to
all initialization targets, including explicit paths and symlinks. There is no
force-overwrite option.

For unattended setup, replace `YOUR_INSTALLED_MODEL_ID` below. Add
`--supports-tools` only if that model supports native function tools:

```sh
redline init --non-interactive \
  --endpoint http://127.0.0.1:11434/v1 \
  --model YOUR_INSTALLED_MODEL_ID
```

Local setup defaults to `openai-chat-completions` and no authentication. Hosted
setup translates compatible catalog APIs into the existing Chat or Responses
configuration protocols. OpenAI and OpenRouter retain their named API-key
references; other providers suggest the editable reference `REDLINE_MODEL_KEY`.
The OpenAI SDK driver can call a local compatible server without an
OpenAI account or a dummy API key. Both warmup and review select the same binding.
Other capabilities are conservatively undeclared; initialization does not force
a reasoning parameter off. See [Models and budgets](../guides/models-and-budgets.md)
before enabling controls or sizing a review for the server's actual context window.

## Inspect and edit settings

These commands use the default file and make no model calls:

```sh
redline config get roles
redline config get review.concurrency
redline config get --stored
redline config set review.concurrency 2
```

`get` prints JSON with effective defaults. `--stored` shows only what the file
contains. Dotted keys use numeric array indices, such as `bindings.0.model`.
`set` accepts JSON values, or plain text when the argument is not valid JSON.
Quote a JSON string explicitly when its text would otherwise parse as a number,
boolean, or null. Unknown keys and invalid values fail without changing the file.
Successful edits validate the whole result and replace the file atomically.
Unlike initialization, `set` is an explicit request to edit an existing file.

Use `--help` on any command, for example `redline config init --help`.

## Select a hosted endpoint when needed

For an approved hosted Chat endpoint, select an environment-variable reference,
not the key itself:

```sh
redline init --provider openai --config /absolute/private/hosted.json \
  --non-interactive --model YOUR_HOSTED_MODEL_ID \
  --endpoint https://api.openai.com/v1 --protocol openai-chat-completions \
  --credential-env REDLINE_MODEL_KEY
```

Use `--provider openrouter` for OpenRouter's built-in URL and default
`OPENROUTER_API_KEY` reference. Without `--credential-env`, OpenAI uses
`OPENAI_API_KEY`. An explicit `--endpoint` can override either preset for a
trusted proxy, but the wizard never asks for a hosted provider's URL.

Initialization and config inspection do not need that variable's value. Before
a review, supply only the selected credential. In Bash:

```bash
read -r -s -p "Model API key: " REDLINE_MODEL_KEY
export REDLINE_MODEL_KEY
printf '\n'
```

The key must be nonempty and contain no newline. Do not put it in config JSON,
CLI arguments, a report, a URL, or a help request. Redline does not discover
ambient SDK credentials or silently switch to a cloud model.

## Manual configuration alternative

The following minimal example declares native tools. Use it only after confirming
that support, and replace `YOUR_INSTALLED_MODEL_ID` with the actual local model:

```json
{
  "bindings": [
    {
      "id": "local-review",
      "driver": "openai",
      "protocol": "openai-chat-completions",
      "provider": "local",
      "baseURL": "http://127.0.0.1:11434/v1",
      "model": "YOUR_INSTALLED_MODEL_ID",
      "credential": { "kind": "none" },
      "capabilities": {
        "tools": true,
        "strictJson": false,
        "temperature": false,
        "reasoningEfforts": [],
        "reasoningSummaries": []
      }
    }
  ],
  "roles": { "warmup": "local-review", "review": "local-review" }
}
```

Only `bindings` and `roles` are required at the root. Omitted settings use the
[configuration defaults](../reference/configuration.md#defaults). Keep manually
created files private, for example with `chmod 600` on Unix. Initialization and
explicit edits write private files without changing unrelated settings.

## Know which file will load

Without `--config`, commands select `~/.config/redline/redline.json`, using `HOME`
on Unix and `USERPROFILE` on Windows. To select a different complete configuration,
pass `--config /absolute/private/local.json` to the command. Files never merge.
If the flag repeats, its last value selects the one file.

Redline does not search the repository, parent directories or `XDG_CONFIG_HOME`.
Reviews reject files that resolve inside the reviewed repository, including
through symlinks. A missing or invalid explicit file has no fallback. A missing
default reports an error and suggests `redline init`; reviews never create it.
`status` and all `--help` commands work without configuration or credentials.

## Next

[Run your first review](./first-review.md) on a small change. The default run
allows 20 model calls, 20,000 output tokens and two minutes for all stages.
Review the [budget guide](../guides/models-and-budgets.md) before selecting a
larger target. Raising a limit permits more work and potential cost. Initialization
success proves file validity, not live model compatibility or review quality.
