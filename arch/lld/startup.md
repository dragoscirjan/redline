---
docId: L01
verified: "94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4"
updatedFor: "issue-343 based on be83b01; previous issue-322 based on d1d09e8 and issue-330 based on ddc8772"
status: implemented
---

# Startup and trusted configuration

Owner: [H01 application control](../hld/application.md).

## Calls and decisions

`bin/redline.mjs` calls `runtime.mjs::run`. `REDLINE_ENV` selects Node by default or Bun explicitly. A mismatched running runtime is re-executed without a shell or silent fallback. Node requires version 24+ and compiled `dist/cli/main.js`; Bun uses `src/cli/main.ts`. The launcher removes its selector before passing the environment to `main`.

`src/cli/main.ts` exports `cli(args, environment)`, a reusable Effect. `main` runs it once and returns a promise for the exit code. Each execution reads the package version and builds a new Commander parser. Synchronous parsing selects the action for status, configuration, local review or unavailable RPC. Commander handles help and syntax errors before any selected action runs.

Only review calls `reviewRequest` to validate the target and `loadConfiguration` to resolve its trusted configuration:

1. Selects `--config`, or `~/.config/redline/redline.json` using the supported home environment.
2. Requires absolute paths and resolves the reviewed Git root.
3. Rejects configuration inside that repository, unreadable/oversized data and unknown/invalid settings.
4. Applies defaults, validates the single local OpenAI model and its capabilities and selected tool configuration.
5. Resolves only referenced environment credentials. Configured stdio executable/cwd must resolve outside reviewed content.

There is no repository configuration discovery or XDG fallback. Never inspect a credential file to infer this interface.

## Configuration commands without review

Configuration management under issue #305 is separate from model execution.
`src/cli/config.ts` registers `init`, `config init`, `config get`, and `config set`.
`scripts/generate-provider-catalog.js` reads provider names, API-key/token
availability, API metadata and URLs from the exactly pinned Pi development
library. `mise run config:catalog` regenerates
`src/cli/provider-catalog.generated.ts` and
`src/cli/provider-models.generated.ts`; the configured test command checks that
both snapshots are reproducible and current. The model snapshot contains only
IDs and names and is loaded lazily for interactive model selection. Generation
makes no network requests or auth calls. `src/cli/provider-catalog.ts` consumes
only the bundled data.
Pi's SDK is absent from the installed runtime, and its existing package guard is
unchanged. Catalog exports are data, not provider executors. They do not resolve
auth, refresh catalogs, read credential stores or invoke models. Configuration maps compatible
metadata to the existing Chat/Responses protocols. Unsupported native API entries
remain visible but disabled. The provider catalog does not select a runtime driver. Each review resolves its one
configured model once in application composition, before capture, and reuses it
for warmup and every file-review conversation. Engine selection, including any
future evaluation of Effect's AI packages, is outside this configuration task.

Local remains the default choice and prompts for its endpoint; explicit flags
may override catalog defaults without endpoint discovery. Provider and model
pickers use case-insensitive name/ID filters. Unknown/local models use a custom
ID; `--model` bypasses interactive model selection. Credential-variable names
are requested after model selection, without reading their values. Guided
selection, text and confirmation use `@clack/prompts` on stderr. `SIGINT` or `SIGTERM`
interrupts the prompt Effect and aborts the active prompt. Cancellation returns without
saving. Neither catalog
nor prompt dependencies own model execution or MCP work.
`configurationPath` in `src/application/configuration.ts` selects the same explicit
or default file for these commands and review. `parseConfiguration` applies shared
defaults and validation without resolving credentials. Only `loadConfiguration`,
called during review, resolves selected references and enforces the reviewed
repository's canonical exclusion boundary.

`readConfigurationFile` and `loadConfiguration` use `readConfigurationDocument` to read and validate bounded captured text after resolving the path. Only the review loader checks repository containment. `src/application/configuration-file.ts` excludes runtime credential state from the effective projection.
Initialization writes a private complete temporary file before publishing with
an exclusive hard link. Existing targets and concurrent creators cannot be
clobbered. Explicit edits validate the full sparse result and atomically rename
a private temporary file over the selected resolved path. `saveConfiguration` uses `Effect.acquireUseRelease` to close the file and remove the temporary name on success, failure or interruption. File-operation failures
propagate safe diagnostics rather than raw I/O errors or values. Initialization,
inspection, editing, and help do not create an Effect review scope, connect MCPs,
or invoke a model. Initialization emits one root `model` object. The parser rejects the old `bindings`
and `roles` settings; inspection and editing use dotted paths such as `model.model`.

CI-backed terminals stay unattended even when stdin is a TTY. Unresolved account templates fail before saving; unattended setup needs a complete endpoint override. `CI=false` preserves normal terminal interaction.

## Quantity normalization at the configuration boundary

The issue #322 source candidate, based on `d1d09e8`, replaces public `Ms` and
`Bytes` keys with suffix-free names. It does not change numeric runtime contracts
or report fields. `parseConfiguration` merges the new public defaults, rejects
unknown keys including the old names, then converts only its known quantity
fields inside `configurationInteger`.

`parse-duration` handles duration strings, including compound and permissively
embedded durations. `human-format.parse.bytes` handles SI and IEC byte quantities
with strict casing. `human-format.parse` uses an explicit decimal count `Scale`
and an empty unit to reject unrelated trailing text. The count scale assigns
`m` to million instead of SI milli. Native numbers bypass string parsing.
Library failures become `ConfigurationFailure` in the Effect error channel;
raw library messages and input strings are not exposed.

Every converted result still passes the shared numeric `integer` contract.
`run.maxToolCalls`, `review.maxToolCallsPerFile`, `warmup.maxToolCalls` and
`review.timeoutIncrement` permit zero. Fractional,
non-finite and unsafe-integer results fail. The normalized model output cap
still cannot exceed the run cap. Configuration failure occurs before credential
resolution, capture or model/MCP work. MCP arguments and warmup schemas are not
walked for conversions.

The returned `ReviewConfiguration` retains numeric `RunLimits` and model request
limits with their internal unit suffixes. `readConfigurationFile` projects those
fields back to public names with Effect `Struct.renameKeys`, excluding
`selectedCredentials`. Stored input is a separate document. Validation never
rewrites it, and `saveConfiguration` writes the user's original notation after
validation. Thus `config get run.timeout --stored` can return `"2m"` while ordinary
`config get run.timeout` returns `120000`.

For issue #343, `review.maxToolCallsPerFile` and `warmup.maxToolCalls` each default to 100. An omitted `run.maxToolCalls` remains absent in `RunLimits` and effective configuration; explicit legacy values, including zero and 50, retain global meaning. Numeric preflight still inspects that optional legacy path before generic JSON validation, preserving nonfinite range diagnostics. No parser or editor silently rewrites a stored global cap.

The existing parser tests cover normalization, removed-key rejection and numeric
bounds. CLI configuration tests exercise initialization, stored/effective round
trips and unchanged files after rejected edits. Local review fixtures and
synthetic container configuration producers use the new public names; report
assertions and runtime budgets retain their numeric units. Previous startup
behavior and fixed source links below remain the historical baseline.

## Handoff and failure

After preflight, the CLI prints the unsandboxed-execution warning and starts optional progress reporting. `runReview` races the signal listener in `src/cli/cancellation.ts` against default output preparation and `ReviewApplication.review` with `createLocalReviewLayer`. `SIGINT` or `SIGTERM` interrupts the active work. The CLI removes the listeners and finishes progress before printing the result or diagnostic. Configuration failures exit 2 before review. Runtime failures exit 1. Signal cancellation exits 130. [R04](../reference/statuses.md) owns the full mapping.

The configuration schema/defaults remain canonical in source and the [user configuration reference](https://github.com/dragoscirjan/redline/blob/main/docs/reference/configuration.md). Next: [capture](./capture.md).

## Source and checks

The CLI Effect changes in issue #330 are based on `ddc8772`. `src/cli/review.integration.test.ts` checks repeated execution, interruption and signal cleanup. `src/application/configuration-file.test.ts` checks repeated reads, edits and exclusive creation. The single-model changes in issue #311 are based on `b1b4469`. The fixed source links below identify the preceding baseline.

The configuration-command update is verified at `94ab8fc`; the review runtime retains the catalog's `95b4c2d` baseline. Additional sources:

- [`src/cli/config.ts`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/src/cli/config.ts)
- [`src/application/configuration-file.ts`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/src/application/configuration-file.ts)
- [`src/cli/provider-catalog.ts`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/src/cli/provider-catalog.ts)
- [`scripts/generate-provider-catalog.js`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/scripts/generate-provider-catalog.js)
- [`src/cli/config.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/src/cli/config.integration.test.ts)
- [`src/cli/init.integration.test.ts`](https://github.com/dragoscirjan/redline/blob/94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4/src/cli/init.integration.test.ts)

- [`bin/runtime.mjs`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/bin/runtime.mjs)
- [`src/cli/main.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/cli/main.ts)
- [`src/application/configuration.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.ts)
- [`src/application/configuration.test.ts`](https://github.com/dragoscirjan/redline/blob/95b4c2d30a4f1211aff79074358dda4201be4960/src/application/configuration.test.ts)
