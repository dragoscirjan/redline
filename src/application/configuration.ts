import { realpath } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join } from 'node:path';
import { Effect } from 'effect';
import type { McpServerConfiguration } from '../mcp/contracts.ts';
import { configuration as parseMcpServer, credentialRedactionValues } from '../mcp/contracts.ts';
import { integer, json, keys, object, parseModelBinding, parseModelRequest } from '../model-runtime/contracts.ts';
import type { ModelBinding, ConversationRequest } from '../model-runtime/types.ts';
import { REVIEW_DOCUMENT_SCHEMA } from '../review/document.ts';
import type { FindingScope } from '../review/types.ts';
import { readCapturedTextEffect } from '../revision-source/files.ts';
import { inside, repositoryRootEffect } from '../revision-source/process.ts';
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
  readonly model: ConfiguredBinding;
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
    if (raw.model !== null && typeof raw.model === 'object' && !Array.isArray(raw.model)) {
      const controls: unknown = Reflect.get(raw.model, 'controls');
      counts(controls, DEFAULT_BINDING_CONTROLS, 'model.controls');
      if (controls !== null && typeof controls === 'object' && !Array.isArray(controls))
        counts(
          Reflect.get(controls, 'limits'),
          { ...DEFAULT_BINDING_CONTROLS.limits, toolTimeoutMs: 1 },
          'model.controls.limits',
        );
    }
    const input = mergeDefaults(DEFAULT_CONFIGURATION, object(json(value, code), code));
    keys(input, ['version', 'profile', 'outputMode', 'model', 'run', 'review', 'mcp', 'warmup'], code, [
      'version',
      'profile',
      'model',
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
    field = 'model';
    const model: ConfiguredBinding = (() => {
      const entry = mergeDefaults({ controls: DEFAULT_BINDING_CONTROLS }, object(input.model, code));
      keys(
        entry,
        ['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities', 'controls'],
        code,
      );
      const { controls: rawControls, credential: rawCredential, ...binding } = entry;
      field = 'model.credential';
      const credential = credentialReference(rawCredential);
      field = 'model';
      const parsed = parseModelBinding({ ...binding, credential: { kind: 'none' } });
      if (parsed.driver !== 'openai' || !['openai-chat-completions', 'openai-responses'].includes(parsed.protocol))
        throw new ConfigurationFailure('config-driver-unavailable', 'model.driver');
      field = 'model.controls';
      const controls = object(rawControls, code);
      keys(controls, ['maxOutputTokens', 'limits', 'reasoning', 'temperature'], code, ['maxOutputTokens', 'limits']);
      field = 'model.controls.limits';
      const limits = object(controls.limits, code);
      keys(limits, ['timeoutMs', 'maxRequestBytes', 'maxResponseBytes', 'toolTimeoutMs', 'maxToolResultBytes'], code, [
        'timeoutMs',
        'maxRequestBytes',
        'maxResponseBytes',
      ]);
      field = 'model.controls';
      const request = parseModelRequest({
        ...controls,
        maxOutputTokens: configurationInteger(
          controls.maxOutputTokens,
          'model.controls.maxOutputTokens',
          Number.MAX_SAFE_INTEGER,
        ),
        limits: {
          timeoutMs: configurationInteger(limits.timeoutMs, 'model.controls.limits.timeoutMs', Number.MAX_SAFE_INTEGER),
          maxRequestBytes: configurationInteger(
            limits.maxRequestBytes,
            'model.controls.limits.maxRequestBytes',
            Number.MAX_SAFE_INTEGER,
          ),
          maxResponseBytes: configurationInteger(
            limits.maxResponseBytes,
            'model.controls.limits.maxResponseBytes',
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
        throw new ConfigurationFailure('config-unsupported-control', 'model.controls');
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
                    'model.controls.limits.toolTimeoutMs',
                    Number.MAX_SAFE_INTEGER,
                  ),
                }),
            ...(limits.maxToolResultBytes === undefined
              ? {}
              : {
                  maxToolResultBytes: configurationInteger(
                    limits.maxToolResultBytes,
                    'model.controls.limits.maxToolResultBytes',
                    Number.MAX_SAFE_INTEGER,
                  ),
                }),
          },
          ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        },
      };
    })();
    if (
      outputMode === 'json-object' &&
      (model.protocol !== 'openai-chat-completions' || model.capabilities.jsonObject !== true)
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
    if (model.controls.maxOutputTokens > limits.maxOutputTokens)
      throw new ConfigurationFailure('config-token-budget-conflict', 'model.controls.maxOutputTokens', {
        minimum: 1,
        maximum: limits.maxOutputTokens,
        configured: model.controls.maxOutputTokens,
      });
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
    const { controls: warmupControls, ...warmupBinding } = model;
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
      model,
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

/** Preserve the field diagnostics from synchronous configuration validators. */
export function configurationCheck<A>(check: () => A): Effect.Effect<A, ConfigurationFailure> {
  return Effect.try({
    try: check,
    catch: (error) =>
      error instanceof ConfigurationFailure ? error : new ConfigurationFailure('config-invalid', 'configuration'),
  });
}

/** Callers must resolve the path and enforce any repository exclusion before reading. */
export const readConfigurationDocument = Effect.fnUntraced(function* (path: string) {
  const raw = yield* readCapturedTextEffect(dirname(path), basename(path), 1048576);
  const stored: unknown = yield* Effect.try({
    try: () => JSON.parse(raw),
    catch: () => new ConfigurationFailure('config-json-invalid', 'configuration'),
  });
  const parsed = yield* configurationCheck(() => parseConfiguration(stored));
  return { stored, parsed };
});

export function loadConfiguration(
  inputs: ConfigurationInputs,
): Effect.Effect<ReviewConfiguration, ConfigurationFailure | MissingConfigurationFile> {
  return Effect.gen(function* () {
    const selectedPath = yield* configurationCheck(() => configurationPath(inputs.path, inputs.environment));
    if (!isAbsolute(inputs.repository))
      return yield* Effect.fail(new ConfigurationFailure('config-absolute-path-required', 'repository'));
    const repository = yield* repositoryRootEffect(inputs.repository, inputs.environment).pipe(
      Effect.mapError(() => new ConfigurationFailure('config-repository-unavailable', 'repository')),
    );
    const path = yield* Effect.tryPromise({
      try: () => realpath(selectedPath),
      catch: (error) =>
        error instanceof Error && 'code' in error && error.code === 'ENOENT'
          ? new MissingConfigurationFile()
          : new ConfigurationFailure('config-file-unreadable', 'configuration.path'),
    });
    if (inside(repository, path))
      return yield* Effect.fail(new ConfigurationFailure('config-location-denied', 'configuration.path'));
    const { parsed } = yield* readConfigurationDocument(path).pipe(
      Effect.mapError((error) =>
        error instanceof ConfigurationFailure
          ? error
          : new ConfigurationFailure('config-file-unreadable', 'configuration.path'),
      ),
    );
    const references = new Map<string, string>();
    if (parsed.model.credential.kind === 'api-key')
      references.set(parsed.model.credential.reference, 'model.credential.reference');
    for (const [index, server] of parsed.mcp.entries()) {
      for (const reference of Object.values(server.transport.credentials))
        if (!references.has(reference)) references.set(reference, `mcp[${index}].transport.credentials`);
      if (server.transport.kind === 'stdio') {
        for (const [field, path] of [
          ['executable', server.transport.executable],
          ['cwd', server.transport.cwd],
        ] as const) {
          const resolved = yield* Effect.tryPromise({
            try: () => realpath(path),
            catch: () => new ConfigurationFailure('config-path-unavailable', `mcp[${index}].transport.${field}`),
          });
          if (inside(repository, resolved))
            return yield* Effect.fail(
              new ConfigurationFailure('config-tool-execution-denied', `mcp[${index}].transport.${field}`),
            );
        }
      }
    }
    const selected = new Map<string, string>();
    for (const [reference, field] of references) {
      const value = inputs.environment[reference];
      if (typeof value !== 'string' || value === '' || value.length > 16384 || /[\r\n\0]/u.test(value))
        return yield* Effect.fail(new ConfigurationFailure('config-credential-unavailable', field));
      selected.set(reference, value);
    }
    const selectedCredentials = Object.freeze(Object.fromEntries(selected));
    if (
      credentialRedactionValues(selectedCredentials).some((secret) =>
        ARTIFACT_LITERALS.some((literal) => literal.includes(secret)),
      )
    )
      return yield* Effect.fail(new ConfigurationFailure('config-credential-metadata-conflict', 'credentials'));
    return { ...parsed, selectedCredentials };
  }).pipe(
    Effect.mapError((error) =>
      error instanceof ConfigurationFailure
        ? new ConfigurationFailure(error.code, error.field, error.range, 'trusted')
        : error,
    ),
  );
}
export function validateOfflineProfile(_configuration: ReviewConfiguration): Effect.Effect<OfflineReadiness, Error> {
  return Effect.fail(new Error('Not implemented: offline profile'));
}
