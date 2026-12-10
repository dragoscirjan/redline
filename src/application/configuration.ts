import { realpath } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join, relative, sep } from 'node:path';
import { Effect } from 'effect';
import type { McpServerConfiguration } from '../mcp/contracts.ts';
import { configuration as parseMcpServer, credentialRedactionValues } from '../mcp/contracts.ts';
import { integer, json, keys, object, parseModelBinding, parseModelRequest, text } from '../model-runtime/contracts.ts';
import type { ModelBinding, ConversationRequest } from '../model-runtime/types.ts';
import { REVIEW_DOCUMENT_SCHEMA } from '../review/document.ts';
import type { FindingScope } from '../review/types.ts';
import { readCapturedText } from '../revision-source/files.ts';
import { repositoryRoot } from '../revision-source/process.ts';
import { RunBudget, type RunLimits } from './budget.ts';
import { snapshotWarmupRequest } from './warmup-tools.ts';
import type { WarmupRequest } from './warmup.ts';

function fixedArtifactLiterals(): readonly string[] {
  const literals = new Set<string>(['[REDACTED]']);
  const pending: unknown[] = [REVIEW_DOCUMENT_SCHEMA];
  const visited = new Set<object>();
  while (pending.length > 0) {
    const value = pending.pop();
    if (value === null || typeof value !== 'object' || visited.has(value)) continue;
    visited.add(value);
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    const schema = value as Record<string, unknown>;
    if (typeof schema.const === 'string') literals.add(schema.const);
    if (Array.isArray(schema.enum)) for (const item of schema.enum) if (typeof item === 'string') literals.add(item);
    if (schema.properties !== null && typeof schema.properties === 'object' && !Array.isArray(schema.properties))
      for (const key of Object.keys(schema.properties)) literals.add(key);
    pending.push(...Object.values(schema));
  }
  return [...literals];
}
const ARTIFACT_LITERALS = fixedArtifactLiterals();

export interface ConfigurationRange {
  readonly minimum: number;
  readonly maximum: number;
  readonly configured?: number;
}
export class ConfigurationFailure extends Error {
  readonly code: string;
  readonly field: string;
  readonly range: ConfigurationRange | undefined;
  constructor(code: string, field: string, range?: ConfigurationRange, scope: 'local' | 'trusted' = 'local') {
    super(scope === 'local' ? 'Invalid local review configuration' : 'Invalid trusted review configuration');
    this.code = code;
    this.field = field;
    this.range = range;
  }
}
function configurationInteger(value: unknown, field: string, maximum: number, minimum = 1): number {
  try {
    return integer(value, 'invalid-request', maximum, minimum);
  } catch {
    throw new ConfigurationFailure('config-value-out-of-range', field, {
      minimum,
      maximum,
      ...(typeof value === 'number' && Number.isFinite(value) ? { configured: value } : {}),
    });
  }
}

export class MissingConfigurationFile extends Error {
  constructor() {
    super('Trusted review configuration file not found');
  }
}

export interface ConfigurationInputs {
  readonly path?: string;
  readonly repository: string;
  readonly environment: NodeJS.ProcessEnv;
}
export interface ConfiguredBinding extends ModelBinding {
  readonly controls: Pick<ConversationRequest, 'maxOutputTokens' | 'limits' | 'reasoning' | 'temperature'>;
}
export interface ReviewConfiguration {
  readonly version: 1;
  readonly profile: 'local';
  readonly outputMode: 'portable-json' | 'json-object';
  readonly bindings: readonly ConfiguredBinding[];
  readonly roles: { readonly warmup: string; readonly review: string };
  readonly run: RunLimits;
  readonly review: {
    readonly findingScope: FindingScope;
    readonly concurrency: number;
    readonly maxAttempts: number;
    readonly timeoutIncrementMs: number;
  };
  /** Transport credential values are environment references until application composition. */
  readonly mcp: readonly McpServerConfiguration[];
  readonly warmup: Pick<WarmupRequest, 'components' | 'indexing'>;
  /** In-memory selected references only. Never serialize this configuration. */
  readonly selectedCredentials: Readonly<Record<string, string>>;
}
export type ExecutionProfile = ReviewConfiguration['profile'];
export type OfflineReadiness = never;
const code = 'invalid-request' as const;
const DEFAULT_CONFIGURATION = {
  version: 1,
  profile: 'local',
  outputMode: 'portable-json',
  run: {
    timeoutMs: 120000,
    maxModelCalls: 20,
    maxToolCalls: 50,
    maxOutputTokens: 20000,
    maxRequestBytes: 16777216,
    maxResponseBytes: 16777216,
    maxConversationBytes: 2097152,
  },
  review: { findingScope: 'defects', concurrency: 1, maxAttempts: 2, timeoutIncrementMs: 1000 },
  mcp: [],
  warmup: { components: {}, indexing: { mode: 'disabled' } },
} as const;
const DEFAULT_BINDING_CONTROLS = {
  maxOutputTokens: 4096,
  limits: { timeoutMs: 30000, maxRequestBytes: 1048576, maxResponseBytes: 1048576 },
} as const;

function mergeDefaults(
  defaults: Readonly<Record<string, unknown>>,
  configured: Record<string, unknown>,
): Record<string, unknown> {
  const merged = { ...defaults, ...configured };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = merged[key];
    if (
      fallback !== null &&
      typeof fallback === 'object' &&
      !Array.isArray(fallback) &&
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value)
    )
      merged[key] = mergeDefaults(object(fallback, code), object(value, code));
  }
  return merged;
}
export function credentialReference(value: unknown): ModelBinding['credential'] {
  const input = object(value, code);
  if (input.kind === 'none') {
    keys(input, ['kind'], code);
    return { kind: 'none' };
  }
  keys(input, ['kind', 'reference'], code);
  if (
    input.kind !== 'api-key' ||
    typeof input.reference !== 'string' ||
    !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(input.reference)
  )
    throw new Error('Invalid credential reference');
  return { kind: 'api-key', reference: input.reference };
}
export function parseConfiguration(value: unknown): ReviewConfiguration {
  let field = 'configuration';
  try {
    // Preserve known numeric paths before the generic JSON guard rejects non-finite numbers.
    const counts = (candidate: unknown, defaults: Readonly<Record<string, unknown>>, prefix: string) => {
      if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) return;
      for (const [key, fallback] of Object.entries(defaults)) {
        if (typeof fallback !== 'number' || !Object.hasOwn(candidate, key)) continue;
        const count: unknown = Reflect.get(candidate, key);
        if (typeof count === 'number' && !Number.isFinite(count))
          configurationInteger(
            count,
            `${prefix}.${key}`,
            Number.MAX_SAFE_INTEGER,
            key === 'maxToolCalls' || key === 'timeoutIncrementMs' ? 0 : 1,
          );
      }
    };
    const raw = object(value, code);
    counts(raw.run, DEFAULT_CONFIGURATION.run, 'run');
    counts(raw.review, DEFAULT_CONFIGURATION.review, 'review');
    if (Array.isArray(raw.bindings) && raw.bindings.length <= 8)
      for (const [index, binding] of raw.bindings.entries()) {
        if (binding === null || typeof binding !== 'object' || Array.isArray(binding)) continue;
        const controls: unknown = Reflect.get(binding, 'controls');
        counts(controls, DEFAULT_BINDING_CONTROLS, `bindings[${index}].controls`);
        if (controls !== null && typeof controls === 'object' && !Array.isArray(controls))
          counts(
            Reflect.get(controls, 'limits'),
            { ...DEFAULT_BINDING_CONTROLS.limits, toolTimeoutMs: 1 },
            `bindings[${index}].controls.limits`,
          );
      }
    const input = mergeDefaults(DEFAULT_CONFIGURATION, object(json(value, code), code));
    keys(input, ['version', 'profile', 'outputMode', 'bindings', 'roles', 'run', 'review', 'mcp', 'warmup'], code, [
      'version',
      'profile',
      'bindings',
      'roles',
      'run',
      'review',
      'mcp',
      'warmup',
    ]);
    field = 'outputMode';
    const outputMode = input.outputMode;
    if (outputMode !== 'portable-json' && outputMode !== 'json-object') throw new Error('Unsupported output mode');
    if (input.version !== 1) throw new ConfigurationFailure('config-invalid-value', 'version');
    if (input.profile !== 'local') throw new ConfigurationFailure('config-invalid-value', 'profile');
    field = 'bindings';
    if (!Array.isArray(input.bindings) || input.bindings.length < 1 || input.bindings.length > 8)
      throw new Error('Invalid local configuration');
    const bindings = input.bindings.map((value, index): ConfiguredBinding => {
      field = `bindings[${index}]`;
      const entry = mergeDefaults({ controls: DEFAULT_BINDING_CONTROLS }, object(value, code));
      keys(
        entry,
        ['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities', 'controls'],
        code,
      );
      const { controls: rawControls, credential: rawCredential, ...binding } = entry;
      field = `bindings[${index}].credential`;
      const credential = credentialReference(rawCredential);
      field = `bindings[${index}]`;
      const parsed = parseModelBinding({ ...binding, credential: { kind: 'none' } });
      if (parsed.driver !== 'openai' || !['openai-chat-completions', 'openai-responses'].includes(parsed.protocol))
        throw new ConfigurationFailure('config-driver-unavailable', `bindings[${index}].driver`);
      field = `bindings[${index}].controls`;
      const controls = object(rawControls, code);
      keys(controls, ['maxOutputTokens', 'limits', 'reasoning', 'temperature'], code, ['maxOutputTokens', 'limits']);
      field = `bindings[${index}].controls.limits`;
      const limits = object(controls.limits, code);
      keys(limits, ['timeoutMs', 'maxRequestBytes', 'maxResponseBytes', 'toolTimeoutMs', 'maxToolResultBytes'], code, [
        'timeoutMs',
        'maxRequestBytes',
        'maxResponseBytes',
      ]);
      field = `bindings[${index}].controls`;
      const request = parseModelRequest({
        ...controls,
        maxOutputTokens: configurationInteger(
          controls.maxOutputTokens,
          `bindings[${index}].controls.maxOutputTokens`,
          Number.MAX_SAFE_INTEGER,
        ),
        limits: {
          timeoutMs: configurationInteger(
            limits.timeoutMs,
            `bindings[${index}].controls.limits.timeoutMs`,
            Number.MAX_SAFE_INTEGER,
          ),
          maxRequestBytes: configurationInteger(
            limits.maxRequestBytes,
            `bindings[${index}].controls.limits.maxRequestBytes`,
            Number.MAX_SAFE_INTEGER,
          ),
          maxResponseBytes: configurationInteger(
            limits.maxResponseBytes,
            `bindings[${index}].controls.limits.maxResponseBytes`,
            Number.MAX_SAFE_INTEGER,
          ),
        },
        messages: [{ role: 'user', content: 'Validate trusted controls.' }],
        tools: [],
        output: { mode: 'portable-json', name: 'review', schema: { type: 'object' } },
      });
      if (
        (request.temperature !== undefined && !parsed.capabilities.temperature) ||
        (request.reasoning?.effort !== undefined &&
          !parsed.capabilities.reasoningEfforts.includes(request.reasoning.effort)) ||
        (request.reasoning?.summary !== undefined &&
          (parsed.protocol !== 'openai-responses' ||
            !parsed.capabilities.reasoningSummaries.includes(request.reasoning.summary)))
      )
        throw new ConfigurationFailure('config-unsupported-control', `bindings[${index}].controls`);
      return {
        ...parsed,
        credential,
        controls: {
          maxOutputTokens: request.maxOutputTokens,
          limits: {
            ...request.limits,
            ...(limits.toolTimeoutMs === undefined
              ? {}
              : {
                  toolTimeoutMs: configurationInteger(
                    limits.toolTimeoutMs,
                    `bindings[${index}].controls.limits.toolTimeoutMs`,
                    Number.MAX_SAFE_INTEGER,
                  ),
                }),
            ...(limits.maxToolResultBytes === undefined
              ? {}
              : {
                  maxToolResultBytes: configurationInteger(
                    limits.maxToolResultBytes,
                    `bindings[${index}].controls.limits.maxToolResultBytes`,
                    Number.MAX_SAFE_INTEGER,
                  ),
                }),
          },
          ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        },
      };
    });
    field = 'bindings';
    if (new Set(bindings.map((binding) => binding.id)).size !== bindings.length) throw new Error('Duplicate binding');
    field = 'roles';
    const roles = object(input.roles, code);
    keys(roles, ['warmup', 'review'], code);
    const selectedRoles = { warmup: text(roles.warmup, code), review: text(roles.review, code) };
    if (Object.values(selectedRoles).some((id) => !bindings.some((binding) => binding.id === id)))
      throw new Error('Unknown role binding');
    if (
      outputMode === 'json-object' &&
      bindings.some(
        (binding) =>
          Object.values(selectedRoles).includes(binding.id) &&
          (binding.protocol !== 'openai-chat-completions' || binding.capabilities.jsonObject !== true),
      )
    )
      throw new ConfigurationFailure('config-unsupported-control', 'outputMode');
    field = 'run';
    const run = object(input.run, code);
    keys(
      run,
      [
        'timeoutMs',
        'maxModelCalls',
        'maxToolCalls',
        'maxOutputTokens',
        'maxRequestBytes',
        'maxResponseBytes',
        'maxConversationBytes',
      ],
      code,
    );
    const limits: RunLimits = {
      timeoutMs: configurationInteger(run.timeoutMs, 'run.timeoutMs', Number.MAX_SAFE_INTEGER),
      maxModelCalls: configurationInteger(run.maxModelCalls, 'run.maxModelCalls', Number.MAX_SAFE_INTEGER),
      maxToolCalls: configurationInteger(run.maxToolCalls, 'run.maxToolCalls', Number.MAX_SAFE_INTEGER, 0),
      maxOutputTokens: configurationInteger(run.maxOutputTokens, 'run.maxOutputTokens', Number.MAX_SAFE_INTEGER),
      maxRequestBytes: configurationInteger(run.maxRequestBytes, 'run.maxRequestBytes', Number.MAX_SAFE_INTEGER),
      maxResponseBytes: configurationInteger(run.maxResponseBytes, 'run.maxResponseBytes', Number.MAX_SAFE_INTEGER),
      maxConversationBytes: configurationInteger(
        run.maxConversationBytes,
        'run.maxConversationBytes',
        Number.MAX_SAFE_INTEGER,
      ),
    };
    new RunBudget(limits);
    for (const [index, binding] of bindings.entries()) {
      if (
        Object.values(selectedRoles).includes(binding.id) &&
        binding.controls.maxOutputTokens > limits.maxOutputTokens
      )
        throw new ConfigurationFailure('config-token-budget-conflict', `bindings[${index}].controls.maxOutputTokens`, {
          minimum: 1,
          maximum: limits.maxOutputTokens,
          configured: binding.controls.maxOutputTokens,
        });
    }
    field = 'review';
    const review = object(input.review, code);
    keys(review, ['findingScope', 'concurrency', 'maxAttempts', 'timeoutIncrementMs'], code);
    if (review.findingScope !== 'defects' && review.findingScope !== 'defects-and-risks')
      throw new Error('Unknown finding scope');
    field = 'mcp';
    if (!Array.isArray(input.mcp)) throw new Error('Invalid MCP configuration');
    const mcp = input.mcp.map((value, index) => {
      field = `mcp[${index}]`;
      return parseMcpServer(value, 'local');
    });
    field = 'mcp';
    if (new Set(mcp.map((server) => server.id)).size !== mcp.length) throw new Error('Duplicate MCP connection');
    for (const server of mcp)
      for (const reference of Object.values(server.transport.credentials))
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(reference)) throw new Error('Invalid tool credential reference');
    field = 'warmup';
    const warmup = object(input.warmup, code);
    keys(warmup, ['components', 'indexing'], code);
    const selected = bindings.find((binding) => binding.id === selectedRoles.warmup);
    if (selected === undefined) throw new Error('Unknown warmup binding');
    const { controls: warmupControls, ...warmupBinding } = selected;
    const request = snapshotWarmupRequest({
      binding: { ...warmupBinding, credential: { kind: 'none' } },
      controls: warmupControls,
      outputMode,
      components: warmup.components,
      indexing: warmup.indexing,
    });
    return {
      version: 1,
      profile: 'local',
      outputMode,
      bindings,
      roles: selectedRoles,
      run: limits,
      review: {
        findingScope: review.findingScope,
        concurrency: configurationInteger(review.concurrency, 'review.concurrency', Number.MAX_SAFE_INTEGER),
        maxAttempts: configurationInteger(review.maxAttempts, 'review.maxAttempts', Number.MAX_SAFE_INTEGER),
        timeoutIncrementMs: configurationInteger(
          review.timeoutIncrementMs,
          'review.timeoutIncrementMs',
          Number.MAX_SAFE_INTEGER,
          0,
        ),
      },
      mcp,
      warmup: { components: request.components, indexing: request.indexing },
      selectedCredentials: {},
    };
  } catch (error) {
    if (error instanceof ConfigurationFailure) throw error;
    throw new ConfigurationFailure('config-invalid-value', field);
  }
}

export function configurationPath(path: string | undefined, environment: NodeJS.ProcessEnv): string {
  if (path !== undefined) {
    if (!isAbsolute(path)) throw new ConfigurationFailure('config-absolute-path-required', 'configuration.path');
    return path;
  }
  const home = process.platform === 'win32' ? environment.USERPROFILE : environment.HOME;
  if (typeof home !== 'string' || !isAbsolute(home))
    throw new ConfigurationFailure('config-home-unavailable', 'configuration.path');
  return join(home, '.config', 'redline', 'redline.json');
}

export function loadConfiguration(inputs: ConfigurationInputs): Effect.Effect<ReviewConfiguration, Error> {
  return Effect.tryPromise({
    try: async (signal) => {
      const selectedPath = configurationPath(inputs.path, inputs.environment);
      if (!isAbsolute(inputs.repository)) throw new ConfigurationFailure('config-absolute-path-required', 'repository');
      const repository = await repositoryRoot(inputs.repository, inputs.environment, signal).catch(() => {
        throw new ConfigurationFailure('config-repository-unavailable', 'repository');
      });
      const within = (path: string): boolean => {
        const rel = relative(repository, path);
        return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
      };
      const path = await realpath(selectedPath).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw new MissingConfigurationFile();
        throw new ConfigurationFailure('config-file-unreadable', 'configuration.path');
      });
      if (within(path)) throw new ConfigurationFailure('config-location-denied', 'configuration.path');
      const raw = await readCapturedText(dirname(path), basename(path), 1048576, signal).catch(() => {
        throw new ConfigurationFailure('config-file-unreadable', 'configuration.path');
      });
      let value: unknown;
      try {
        value = JSON.parse(raw);
      } catch {
        throw new ConfigurationFailure('config-json-invalid', 'configuration');
      }
      const parsed = parseConfiguration(value);
      const references = new Map<string, string>();
      for (const [index, binding] of parsed.bindings.entries())
        if (Object.values(parsed.roles).includes(binding.id) && binding.credential.kind === 'api-key')
          references.set(binding.credential.reference, `bindings[${index}].credential.reference`);
      for (const [index, server] of parsed.mcp.entries()) {
        for (const reference of Object.values(server.transport.credentials))
          if (!references.has(reference)) references.set(reference, `mcp[${index}].transport.credentials`);
        if (server.transport.kind === 'stdio') {
          for (const [field, path] of [
            ['executable', server.transport.executable],
            ['cwd', server.transport.cwd],
          ] as const) {
            const resolved = await realpath(path).catch(() => {
              throw new ConfigurationFailure('config-path-unavailable', `mcp[${index}].transport.${field}`);
            });
            if (within(resolved))
              throw new ConfigurationFailure('config-tool-execution-denied', `mcp[${index}].transport.${field}`);
          }
        }
      }
      const selectedCredentials = Object.fromEntries(
        [...references].map(([reference, field]) => {
          const value = inputs.environment[reference];
          if (typeof value !== 'string' || value === '' || value.length > 16384 || /[\r\n\0]/u.test(value))
            throw new ConfigurationFailure('config-credential-unavailable', field);
          return [reference, value];
        }),
      );
      if (
        credentialRedactionValues(selectedCredentials).some((secret) =>
          ARTIFACT_LITERALS.some((literal) => literal.includes(secret)),
        )
      )
        throw new ConfigurationFailure('config-credential-metadata-conflict', 'credentials');
      return { ...parsed, selectedCredentials: Object.freeze(selectedCredentials) };
    },
    catch: (error) =>
      error instanceof MissingConfigurationFile
        ? error
        : error instanceof ConfigurationFailure
          ? new ConfigurationFailure(error.code, error.field, error.range, 'trusted')
          : new ConfigurationFailure('config-invalid', 'configuration', undefined, 'trusted'),
  });
}
export function validateOfflineProfile(_configuration: ReviewConfiguration): Effect.Effect<OfflineReadiness, Error> {
  return Effect.fail(new Error('Not implemented: offline profile'));
}
