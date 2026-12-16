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

Keep configuration outside the canonical repository you will review. In an
interactive terminal, run:

```sh
redline init
```

`redline config init` is equivalent. Use the selection menu to choose the LLM
provider first. Local model is the default. Type to filter by provider name or ID,
then use arrow keys and Enter. Matching ignores case and surrounding spaces.
Tool support and the final save use confirmation prompts.

Choose a provider from the list. Known hosted providers supply their default
API URL; some also need an account ID or resource name. Unavailable entries are
disabled, and browser-based login is not supported. Use `redline init --help` to
see the current provider IDs. A listed provider does not guarantee that your
account or chosen model supports the requested configuration.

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
setup chooses the protocol for your selected provider: OpenAI defaults to
Responses, and OpenRouter defaults to Chat. OpenAI and OpenRouter retain their named API-key
references; other providers suggest the editable reference `REDLINE_MODEL_KEY`.
A compatible local server does not require an OpenAI account or a dummy API key. Every review phase uses the one configured model.
Other capabilities are conservatively undeclared; initialization does not force
a reasoning parameter off. See [Models and budgets](../guides/models-and-budgets.md)
before enabling controls or sizing a review for the server's actual context window.

## Inspect and edit settings

These commands use the default file and make no model calls:

```sh
redline config get model.model
redline config get review.concurrency
redline config get --stored
redline config set review.concurrency 2
redline config set run.timeout 20m
redline config set run.maxRequest 16MiB
redline config get run.timeout
```

`get` prints JSON with effective defaults. `--stored` shows only what the file
contains. Dotted keys select fields, such as `model.model`; numeric indices select array entries, such as `mcp.0.id`.
`set` accepts JSON values, or plain text when the argument is not valid JSON.
Quote a JSON string explicitly when its text would otherwise parse as a number,
boolean, or null. Unknown keys and invalid values fail without changing the file.
Successful edits validate the whole result and replace the file atomically.
Unlike initialization, `set` is an explicit request to edit an existing file.

Duration and byte-size settings accept readable quantities. For example,
`run.timeout` accepts `"20m"` and `run.maxRequest` accepts `"16MiB"`. The commands
above retain those strings in the file; `get run.timeout` prints `1200000`, while
`get run.timeout --stored` prints `"20m"`. See the
[accepted quantity values](../reference/configuration.md#quantity-values) for
units and constraints.

Use `--help` on any command, for example `redline config init --help`.

For each setting's type, default, constraints and examples, use the
[property-by-property configuration reference](../reference/configuration.md#root-settings).
It explains every predefined value, including
[reasoning controls](../reference/configuration.md#model-controls-reasoning),
[finding scope](../reference/configuration.md#review-findingscope), and
[MCP transports](../reference/configuration.md#mcp-transport-kind).
Capability declarations describe support; they do not enable a control or prove
that the endpoint accepts it.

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
unselected credentials or silently switch to a cloud model.

## Manual configuration alternative

The following minimal example declares native tools. Use it only after confirming
that support, and replace `YOUR_INSTALLED_MODEL_ID` with the actual local model:

```json
{
  "model": {
    "id": "local-review",
    "driver": "openai",
    "protocol": "openai-chat-completions",
    "provider": "local",
    "baseURL": "http://127.0.0.1:11434/v1",
    "model": "YOUR_INSTALLED_MODEL_ID",
    "credential": {
      "kind": "none"
    },
    "capabilities": {
      "tools": true,
      "strictJson": false,
      "temperature": false,
      "reasoningEfforts": [],
      "reasoningSummaries": []
    }
  }
}
```

Only `model` is required at the root. Omitted settings use the
[property defaults](../reference/configuration.md#defaults). For the meaning
of each model field, see [Model and credentials](../reference/configuration.md#bindings-and-credentials)
and [Capability fields](../reference/configuration.md#capability-fields).
Keep manually created files private, for example with `chmod 600` on Unix.
Initialization and explicit edits write private files without changing unrelated
settings.

The one `model` object applies to warmup, file reviews, tool continuations,
retries and corrections. There is no per-phase model selection or fallback model.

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
allows 20 model calls, 20,000 output tokens and 20 minutes for all stages.
Review the [budget guide](../guides/models-and-budgets.md) before selecting a
larger target. Raising a limit permits more work and potential cost. Initialization
success proves file validity, not live model compatibility or review quality.
