import { autocomplete, confirm, isCancel, select, text } from '@clack/prompts';
import { Command, Option } from 'commander';
import {
  configurationExists,
  createConfiguration,
  readConfigurationFile,
  configurationValue,
  editConfiguration,
} from '../application/configuration-file.ts';
import { ConfigurationFailure, configurationPath } from '../application/configuration.ts';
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

function providerDefaults(options: InitOptions, command: Command): void {
  const selectedProtocol = command.getOptionValueSource('protocol') === 'cli' ? options.protocol : undefined;
  if (
    selectedProtocol !== undefined &&
    selectedProtocol !== 'openai-chat-completions' &&
    selectedProtocol !== 'openai-responses'
  )
    throw new ConfigurationFailure('config-invalid', 'protocol');
  const model = options.endpoint
    ? { protocol: selectedProtocol ?? 'openai-chat-completions', baseURL: options.endpoint }
    : catalogConnection(options.provider, selectedProtocol);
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
}

function configurationError(error: unknown, fallback: string): void {
  const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
  process.stderr.write(
    missing
      ? 'redline: config-file-not-found; default is ~/.config/redline/redline.json; run redline init or select --config <absolute-path>\n'
      : error instanceof ProviderCatalogUnavailable
        ? 'redline: config-provider-api-unavailable; catalog metadata does not add engine support; use a compatible endpoint/protocol or select another provider\n'
        : `redline: ${error instanceof ConfigurationFailure ? error.code : fallback}\n`,
  );
}

async function promptInitialization(options: InitOptions, command: Command): Promise<boolean> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGTERM', abort);
  const context = { input: process.stdin, output: process.stderr, signal: controller.signal };
  const ask = async (message: string, defaultValue?: string) => {
    const answer = await text({
      ...context,
      message,
      ...(defaultValue === undefined ? {} : { defaultValue }),
      validate: (value) => (value?.trim() || defaultValue ? undefined : 'Enter a value'),
    });
    if (isCancel(answer)) throw new ConfigurationFailure('config-init-cancelled', 'configuration');
    return answer.trim() || defaultValue || '';
  };
  try {
    if (command.getOptionValueSource('provider') === 'default') {
      const provider = await autocomplete<string>({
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
      });
      if (isCancel(provider)) return false;
      options.provider = provider;
    }
    if (options.provider === 'local') options.endpoint ??= await ask('Local model API endpoint', LOCAL_ENDPOINT);
    if (options.model === undefined) {
      const models = await bundledModels(options.provider);
      if (models.length === 0) options.model = await ask('Model ID');
      else {
        const selected = await autocomplete<number>({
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
        });
        if (isCancel(selected)) return false;
        if (selected === -1) options.model = await ask('Model ID');
        else {
          const model = models[selected];
          if (!Number.isInteger(selected) || model === undefined)
            throw new ConfigurationFailure('config-init-input-invalid', 'model');
          options.model = model.id;
        }
      }
    }
    providerDefaults(options, command);
    if (!options.endpoint && options.provider === 'azure') {
      const resource = await ask('Azure OpenAI resource name');
      if (!/^[A-Za-z0-9-]+$/u.test(resource)) throw new ConfigurationFailure('config-init-input-invalid', 'resource');
      options.endpoint = `https://${resource}.openai.azure.com/openai/v1`;
    }
    if (options.endpoint) {
      for (const match of [...options.endpoint.matchAll(/\{([^}]+)\}/gu)]) {
        const value = await ask(`Provider connection parameter ${match[1]}`);
        if (!/^[A-Za-z0-9._-]+$/u.test(value))
          throw new ConfigurationFailure('config-init-input-invalid', 'connection');
        options.endpoint = options.endpoint.replaceAll(match[0], value);
      }
    }
    if (options.provider === 'local' && command.getOptionValueSource('auth') !== 'cli') {
      const auth = await select<'none' | 'api-key'>({
        ...context,
        message: 'Authentication',
        initialValue: 'none',
        options: [
          { value: 'none', label: 'No authentication' },
          { value: 'api-key', label: 'API key from an environment variable' },
        ],
      });
      if (isCancel(auth)) return false;
      options.auth = auth;
    }
    if (options.auth === 'api-key' && command.getOptionValueSource('credentialEnv') !== 'cli')
      options.credentialEnv = await ask('Credential environment variable name, not its value', options.credentialEnv);
    if (options.supportsTools === undefined) {
      const tools = await confirm({
        ...context,
        message: 'Does this model support native tool calls?',
        initialValue: false,
      });
      if (isCancel(tools)) return false;
      options.supportsTools = tools;
    }
    process.stderr.write(
      'No model will be called. Other capabilities remain undeclared until explicitly configured.\n',
    );
    const accepted = await confirm({ ...context, message: 'Create this configuration?', initialValue: false });
    return isCancel(accepted) ? false : accepted;
  } catch (error) {
    if (controller.signal.aborted || (error instanceof ConfigurationFailure && error.code === 'config-init-cancelled'))
      return false;
    throw error;
  } finally {
    process.removeListener('SIGTERM', abort);
  }
}

export function addConfigurationCommands(
  root: Command,
  environment: NodeJS.ProcessEnv,
  failed: (code: number) => void,
): void {
  const pathHelp =
    'One complete file; defaults to ~/.config/redline/redline.json. Repeated --config selects the last path, never merges';
  const config = root.command('config').description('Initialize, inspect, and edit one trusted private configuration');
  config
    .command('get [key]')
    .description(
      'Print effective configuration as JSON; dotted keys use numeric array indices, such as bindings.0.model',
    )
    .option('--config <absolute-path>', pathHelp)
    .option('--stored', 'Print stored values only, without expanding defaults')
    .action(async (key: string | undefined, options: { config?: string; stored?: boolean }) => {
      try {
        const document = await readConfigurationFile(configurationPath(options.config, environment));
        const selected = options.stored ? document.stored : document.effective;
        process.stdout.write(
          JSON.stringify(key === undefined ? selected : configurationValue(selected, key), null, 2) + '\n',
        );
      } catch (error) {
        configurationError(error, 'config-file-unreadable');
        failed(2);
      }
    });
  config
    .command('set <key> <value>')
    .description(
      'Validate and atomically edit one dotted key; numeric segments index arrays. Values are JSON, or text if not JSON',
    )
    .option('--config <absolute-path>', pathHelp)
    .action(async (key: string, value: string, options: { config?: string }) => {
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(value);
        } catch {
          parsed = value;
        }
        await editConfiguration(configurationPath(options.config, environment), key, parsed);
        process.stdout.write('redline: configuration updated\n');
      } catch (error) {
        configurationError(error, 'config-write-failed');
        failed(2);
      }
    });
  for (const command of [root.command('init'), config.command('init')]) {
    command
      .description('Create a minimal private configuration without model calls; existing targets are never overwritten')
      .option('--config <absolute-path>', pathHelp)
      .addOption(
        new Option(
          '--provider <provider>',
          'local uses your server URL; all hosted choices come from the offline Pi API-key provider/model catalog; OAuth login is excluded',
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
          'openai-chat-completions uses /chat/completions; openai-responses uses /responses. Catalog defaults never add new engine APIs',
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
          '\nProvider metadata from pi-ai. Listing is not a runtime-support claim:\n' +
          providerCatalog()
            .map(
              (entry) =>
                `  ${entry.id}: ${entry.name}; APIs: ${entry.apis.join(', ') || 'none'}; ${
                  entry.connections.some(
                    (model) => model.api === 'openai-completions' || model.api === 'openai-responses',
                  )
                    ? 'maps to an existing configuration API'
                    : 'unavailable in the existing runtime'
                }`,
            )
            .join('\n'),
      )
      .action(async (options: InitOptions, command: Command) => {
        try {
          const path = configurationPath(options.config, environment);
          if (await configurationExists(path)) {
            process.stderr.write('redline: warning: configuration target already exists; unchanged\n');
            return;
          }
          const interactive =
            !options.nonInteractive && process.stdin.isTTY === true && (!environment.CI || environment.CI === 'false');
          if (!interactive) providerDefaults(options, command);
          if (interactive && !(await promptInitialization(options, command))) {
            process.stderr.write('redline: initialization cancelled; no file created\n');
            return;
          }
          if (!options.endpoint || !options.model || /\{[^}]+\}/u.test(options.endpoint))
            throw new ConfigurationFailure('config-init-input-required', 'endpoint/model');
          if (!['none', 'api-key'].includes(options.auth))
            throw new ConfigurationFailure('config-init-input-invalid', 'auth');
          if (options.auth === 'none' && options.credentialEnv !== undefined)
            throw new ConfigurationFailure('config-invalid', 'credential-env');
          const value = {
            bindings: [
              {
                id: 'review',
                driver: 'openai',
                protocol: options.protocol,
                provider: options.provider,
                baseURL: options.endpoint,
                model: options.model,
                credential:
                  options.auth === 'none' ? { kind: 'none' } : { kind: 'api-key', reference: options.credentialEnv },
                capabilities: {
                  tools: options.supportsTools === true,
                  strictJson: false,
                  temperature: false,
                  reasoningEfforts: [],
                  reasoningSummaries: [],
                },
              },
            ],
            roles: { warmup: 'review', review: 'review' },
          };
          const created = await createConfiguration(path, value);
          if (created) process.stdout.write('redline: configuration created; no endpoint was contacted\n');
          else process.stderr.write('redline: warning: configuration target already exists; unchanged\n');
        } catch (error) {
          configurationError(error, 'config-write-failed');
          failed(2);
        }
      });
  }
}
