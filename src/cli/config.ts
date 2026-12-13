import { autocomplete, type CANCEL_SYMBOL, confirm, isCancel, select, text } from '@clack/prompts';
import { Command, Option } from 'commander';
import { Cause, Effect } from 'effect';
import {
  configurationExists,
  createConfiguration,
  readConfigurationFile,
  configurationValue,
  editConfiguration,
} from '../application/configuration-file.ts';
import { configurationCheck, ConfigurationFailure, configurationPath } from '../application/configuration.ts';
import { cancellation } from './cancellation.ts';
import {
  apiKeyProviders,
  bundledModels,
  catalogConnection,
  providerCatalog,
  ProviderCatalogUnavailable,
} from './provider-catalog.ts';

const LOCAL_ENDPOINT = 'http://127.0.0.1:11434/v1';

interface InitOptions {
  provider: string;
  config?: string;
  endpoint?: string;
  model?: string;
  protocol: string;
  auth: string;
  credentialEnv?: string;
  supportsTools?: boolean;
  nonInteractive?: boolean;
}

const providerDefaults = Effect.fnUntraced(function* (options: InitOptions, command: Command) {
  const selectedProtocol = command.getOptionValueSource('protocol') === 'cli' ? options.protocol : undefined;
  if (
    selectedProtocol !== undefined &&
    selectedProtocol !== 'openai-chat-completions' &&
    selectedProtocol !== 'openai-responses'
  )
    return yield* Effect.fail(new ConfigurationFailure('config-invalid', 'protocol'));
  const model = options.endpoint
    ? { protocol: selectedProtocol ?? 'openai-chat-completions', baseURL: options.endpoint }
    : yield* Effect.try(() => catalogConnection(options.provider, selectedProtocol));
  options.protocol = model.protocol;
  if (options.provider !== 'local' && !options.endpoint && model.baseURL) options.endpoint = model.baseURL;
  if (command.getOptionValueSource('auth') !== 'cli') options.auth = options.provider === 'local' ? 'none' : 'api-key';
  if (options.auth === 'api-key' && options.provider !== 'local')
    options.credentialEnv ??=
      options.provider === 'openai'
        ? 'OPENAI_API_KEY'
        : options.provider === 'openrouter'
          ? 'OPENROUTER_API_KEY'
          : 'REDLINE_MODEL_KEY';
});

function configurationError(error: unknown, fallback: string): void {
  const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
  process.stderr.write(
    missing
      ? 'redline: config-file-not-found; default is ~/.config/redline/redline.json; run redline init or select --config <absolute-path>\n'
      : error instanceof ProviderCatalogUnavailable
        ? 'redline: config-provider-api-unavailable; no compatible connection for the selected provider and protocol; supply a compatible endpoint or select another provider\n'
        : `redline: ${error instanceof ConfigurationFailure ? error.code : fallback}\n`,
  );
}

interface PromptContext {
  readonly input: typeof process.stdin;
  readonly output: typeof process.stderr;
  readonly signal: AbortSignal;
}

function prompt<A>(ask: (context: PromptContext) => Promise<A | typeof CANCEL_SYMBOL>) {
  return Effect.tryPromise((signal) => ask({ input: process.stdin, output: process.stderr, signal })).pipe(
    Effect.flatMap((answer) => (isCancel(answer) ? Effect.fail('cancelled' as const) : Effect.succeed(answer))),
  );
}

const promptInitialization = Effect.fnUntraced(function* (options: InitOptions, command: Command) {
  const ask = (message: string, defaultValue?: string) =>
    prompt((context) =>
      text({
        ...context,
        message,
        ...(defaultValue === undefined ? {} : { defaultValue }),
        validate: (value) => (value?.trim() || defaultValue ? undefined : 'Enter a value'),
      }),
    ).pipe(Effect.map((answer) => answer.trim() || defaultValue || ''));
  if (command.getOptionValueSource('provider') === 'default') {
    const provider = yield* prompt((context) =>
      autocomplete<string>({
        ...context,
        message: 'LLM provider',
        placeholder: 'Type to filter by provider name or ID',
        initialValue: 'local',
        maxItems: 8,
        filter: (search, option) =>
          `${option.label ?? ''} ${option.value}`.toLowerCase().includes(search.trim().toLowerCase()),
        options: [
          { value: 'local', label: 'Local model' },
          ...apiKeyProviders().map((entry) => ({
            value: entry.id,
            label: entry.name,
            disabled: !entry.available,
            hint: entry.available ? entry.id : 'API not implemented by the existing runtime',
          })),
        ],
      }),
    );
    options.provider = provider;
  }
  if (options.provider === 'local') options.endpoint ??= yield* ask('Local model API endpoint', LOCAL_ENDPOINT);
  if (options.model === undefined) {
    const models = yield* bundledModels(options.provider);
    if (models.length === 0) options.model = yield* ask('Model ID');
    else {
      const selected = yield* prompt((context) =>
        autocomplete<number>({
          ...context,
          message: 'Model (bundled catalog, not account availability)',
          placeholder: 'Type to filter by model name or ID',
          initialValue: 0,
          maxItems: 8,
          options: [
            ...models.map((model, index) => ({ value: index, label: model.name || model.id, hint: model.id })),
            { value: -1, label: 'Enter a custom model ID', hint: 'Use an unlisted model or deployment' },
          ],
          filter: (search, option) =>
            option.value === -1 ||
            `${option.label ?? ''} ${option.hint ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()),
        }),
      );
      if (selected === -1) options.model = yield* ask('Model ID');
      else {
        const model = models[selected];
        if (!Number.isInteger(selected) || model === undefined)
          return yield* Effect.fail(new ConfigurationFailure('config-init-input-invalid', 'model'));
        options.model = model.id;
      }
    }
  }
  yield* providerDefaults(options, command);
  if (!options.endpoint && options.provider === 'azure') {
    const resource = yield* ask('Azure OpenAI resource name');
    if (!/^[A-Za-z0-9-]+$/u.test(resource))
      return yield* Effect.fail(new ConfigurationFailure('config-init-input-invalid', 'resource'));
    options.endpoint = `https://${resource}.openai.azure.com/openai/v1`;
  }
  if (options.endpoint) {
    for (const match of [...options.endpoint.matchAll(/\{([^}]+)\}/gu)]) {
      const value = yield* ask(`Provider connection parameter ${match[1]}`);
      if (!/^[A-Za-z0-9._-]+$/u.test(value))
        return yield* Effect.fail(new ConfigurationFailure('config-init-input-invalid', 'connection'));
      options.endpoint = options.endpoint.replaceAll(match[0], value);
    }
  }
  if (options.provider === 'local' && command.getOptionValueSource('auth') !== 'cli') {
    const auth = yield* prompt((context) =>
      select<'none' | 'api-key'>({
        ...context,
        message: 'Authentication',
        initialValue: 'none',
        options: [
          { value: 'none', label: 'No authentication' },
          { value: 'api-key', label: 'API key from an environment variable' },
        ],
      }),
    );
    options.auth = auth;
  }
  if (options.auth === 'api-key' && command.getOptionValueSource('credentialEnv') !== 'cli')
    options.credentialEnv = yield* ask('Credential environment variable name, not its value', options.credentialEnv);
  if (options.supportsTools === undefined) {
    const tools = yield* prompt((context) =>
      confirm({
        ...context,
        message: 'Does this model support native tool calls?',
        initialValue: false,
      }),
    );
    options.supportsTools = tools;
  }
  process.stderr.write('No model will be called. Other capabilities remain undeclared until explicitly configured.\n');
  return yield* prompt((context) =>
    confirm({ ...context, message: 'Create this configuration?', initialValue: false }),
  );
});

const initialize = Effect.fnUntraced(function* (
  options: InitOptions,
  command: Command,
  environment: NodeJS.ProcessEnv,
) {
  const path = yield* configurationCheck(() => configurationPath(options.config, environment));
  const existing = 'redline: warning: configuration target already exists; unchanged\n';
  if (yield* configurationExists(path)) {
    process.stderr.write(existing);
    return;
  }
  const interactive =
    !options.nonInteractive && process.stdin.isTTY === true && (!environment.CI || environment.CI === 'false');
  if (interactive) {
    const accepted = yield* Effect.raceFirst(cancellation, promptInitialization(options, command)).pipe(
      Effect.catchIf(
        (error) => error === 'cancelled',
        () => Effect.succeed(false),
      ),
    );
    if (!accepted) {
      process.stderr.write('redline: initialization cancelled; no file created\n');
      return;
    }
  } else yield* providerDefaults(options, command);
  if (!options.endpoint || !options.model || /\{[^}]+\}/u.test(options.endpoint))
    return yield* Effect.fail(new ConfigurationFailure('config-init-input-required', 'endpoint/model'));
  if (!['none', 'api-key'].includes(options.auth))
    return yield* Effect.fail(new ConfigurationFailure('config-init-input-invalid', 'auth'));
  if (options.auth === 'none' && options.credentialEnv !== undefined)
    return yield* Effect.fail(new ConfigurationFailure('config-invalid', 'credential-env'));
  const value = {
    model: {
      id: 'review',
      driver: 'openai',
      protocol: options.protocol,
      provider: options.provider,
      baseURL: options.endpoint,
      model: options.model,
      credential: options.auth === 'none' ? { kind: 'none' } : { kind: 'api-key', reference: options.credentialEnv },
      capabilities: {
        tools: options.supportsTools === true,
        strictJson: false,
        temperature: false,
        reasoningEfforts: [],
        reasoningSummaries: [],
      },
    },
  };
  const created = yield* createConfiguration(path, value);
  if (created) process.stdout.write('redline: configuration created; no endpoint was contacted\n');
  else process.stderr.write(existing);
});

export function addConfigurationCommands(
  root: Command,
  environment: NodeJS.ProcessEnv,
  select: (action: Effect.Effect<number>) => void,
): void {
  const action = (effect: Effect.Effect<void, Error>, fallback: string) =>
    select(
      effect.pipe(
        Effect.match({
          onSuccess: () => 0,
          onFailure: (error) => {
            configurationError(Cause.isUnknownError(error) ? error.cause : error, fallback);
            return 2;
          },
        }),
      ),
    );
  const pathHelp =
    'One complete file; defaults to ~/.config/redline/redline.json. Repeated --config selects the last path, never merges';
  const config = root.command('config').description('Initialize, inspect, and edit one trusted private configuration');
  config
    .command('get [key]')
    .description('Print effective configuration as JSON; dotted keys select fields, such as model.model')
    .option('--config <absolute-path>', pathHelp)
    .option('--stored', 'Print stored values only, without expanding defaults')
    .action((key: string | undefined, options: { config?: string; stored?: boolean }) => {
      action(
        Effect.gen(function* () {
          const path = yield* configurationCheck(() => configurationPath(options.config, environment));
          const document = yield* readConfigurationFile(path);
          const selected = options.stored ? document.stored : document.effective;
          const value =
            key === undefined ? selected : yield* configurationCheck(() => configurationValue(selected, key));
          process.stdout.write(JSON.stringify(value, null, 2) + '\n');
        }),
        'config-file-unreadable',
      );
    });
  config
    .command('set <key> <value>')
    .description(
      'Validate and atomically edit one dotted key; numeric segments index arrays. Values are JSON, or text if not JSON',
    )
    .option('--config <absolute-path>', pathHelp)
    .action((key: string, value: string, options: { config?: string }) => {
      action(
        Effect.gen(function* () {
          const path = yield* configurationCheck(() => configurationPath(options.config, environment));
          const parsed: unknown = yield* Effect.try(() => JSON.parse(value)).pipe(Effect.orElseSucceed(() => value));
          yield* editConfiguration(path, key, parsed);
          process.stdout.write('redline: configuration updated\n');
        }),
        'config-write-failed',
      );
    });
  for (const command of [root.command('init'), config.command('init')]) {
    command
      .description('Create a minimal private configuration without model calls; existing targets are never overwritten')
      .option('--config <absolute-path>', pathHelp)
      .addOption(
        new Option(
          '--provider <provider>',
          'local uses your server URL; known hosted providers supply preset URLs and model choices; browser login is unavailable',
        )
          .choices(['local', ...apiKeyProviders().map((entry) => entry.id)])
          .default('local'),
      )
      .option(
        '--endpoint <url>',
        'Local API base URL, including /v1; optional explicit override for a trusted hosted proxy',
      )
      .option('--model <id>', 'Exact model ID already available at the selected endpoint')
      .addOption(
        new Option(
          '--protocol <protocol>',
          'openai-chat-completions uses /chat/completions; openai-responses uses /responses. Select the protocol supported by your endpoint',
        ).choices(['openai-chat-completions', 'openai-responses']),
      )
      .addOption(
        new Option(
          '--auth <mode>',
          'none sends no authorization, default for local; api-key reads --credential-env during review, default for hosted providers',
        ).choices(['none', 'api-key']),
      )
      .option(
        '--credential-env <name>',
        'Credential variable name, never its value; OPENAI_API_KEY/openai, OPENROUTER_API_KEY/openrouter, otherwise editable REDLINE_MODEL_KEY',
      )
      .option('--supports-tools', 'Declare native tool-call support; omitted means unsupported, not auto-detected')
      .option(
        '--non-interactive',
        'Never prompt; require --model, plus --endpoint for local; hosted providers supply their API URL',
      )
      .addHelpText(
        'after',
        () =>
          '\nProviders, without a guarantee of account access or model compatibility:\n' +
          providerCatalog()
            .map(
              (entry) =>
                `  ${entry.id}: ${entry.name}; ${
                  entry.connections.some(
                    (model) => model.api === 'openai-completions' || model.api === 'openai-responses',
                  )
                    ? 'available in setup'
                    : 'unavailable'
                }`,
            )
            .join('\n'),
      )
      .action((options: InitOptions, command: Command) => {
        action(initialize(options, command, environment), 'config-write-failed');
      });
  }
}
