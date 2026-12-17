import { realpath } from 'node:fs/promises';
import { dirname, basename, isAbsolute, join } from 'node:path';
import { Effect } from 'effect';
import humanFormat from 'human-format';
import parseDuration from 'parse-duration';
import type { McpServerConfiguration } from '../mcp/contracts.ts';
import { configuration as parseMcpServer, credentialRedactionValues } from '../mcp/contracts.ts';
import { integer, json, keys, object, parseModelBinding, parseModelRequest } from '../model-runtime/contracts.ts';
import type { ModelBinding, ConversationRequest } from '../model-runtime/types.ts';
import { REVIEW_DOCUMENT_SCHEMA } from '../review/document.ts';
import type { FindingScope } from '../review/types.ts';
import { readCapturedTextEffect } from '../revision-source/files.ts';
import { inside, repositoryRootEffect } from '../revision-source/process.ts';
import type { RunLimits } from './budget.ts';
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
const COUNT_SCALE = new humanFormat.Scale({
  '': 1,
  k: 1000,
  m: 1000000,
  b: 1000000000,
  g: 1000000000,
  t: 1000000000000,
});

function configurationInteger(
  value: unknown,
  field: string,
  maximum: number,
  minimum = 1,
  kind: 'count' | 'duration' | 'bytes' = 'count',
): Effect.Effect<number, ConfigurationFailure> {
  let normalized = value;
  return Effect.try({
    try: () => {
      if (typeof value === 'string') {
        if (kind === 'duration') normalized = parseDuration(value);
        else if (kind === 'bytes') normalized = humanFormat.parse.bytes(value, { strict: true });
        else normalized = humanFormat.parse(value, { scale: COUNT_SCALE, unit: '' });
      }
      return integer(normalized, 'invalid-request', maximum, minimum);
    },
    catch: () =>
      new ConfigurationFailure('config-value-out-of-range', field, {
        minimum,
        maximum,
        ...(typeof normalized === 'number' && Number.isFinite(normalized) ? { configured: normalized } : {}),
      }),
  });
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
    readonly maxToolCallsPerFile: number;
    readonly timeoutIncrementMs: number;
  };
  /** Transport credential values are environment references until application composition. */
  readonly mcp: readonly McpServerConfiguration[];
  readonly warmup: Pick<WarmupRequest, 'components' | 'indexing'> & { readonly maxToolCalls: number };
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
    timeout: '20m',
    maxModelCalls: 20,
    maxOutputTokens: 20000,
    maxRequest: 16777216,
    maxResponse: 16777216,
    maxConversation: 2097152,
  },
  review: { findingScope: 'defects', concurrency: 1, maxAttempts: 2, maxToolCallsPerFile: 100, timeoutIncrement: '5m' },
  mcp: [],
  warmup: { components: {}, indexing: { mode: 'disabled' }, maxToolCalls: 100 },
} as const;
const DEFAULT_BINDING_CONTROLS = {
  maxOutputTokens: 4096,
  limits: { timeout: 30000, maxRequest: 1048576, maxResponse: 1048576 },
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
export const credentialReference = Effect.fnUntraced(function* (
  value: unknown,
): Effect.fn.Return<ModelBinding['credential'], Error> {
  const input = yield* Effect.try({
    try: () => object(value, code),
    catch: () => new Error('Invalid credential reference'),
  });
  yield* Effect.try({
    try: () => keys(input, input.kind === 'none' ? ['kind'] : ['kind', 'reference'], code),
    catch: () => new Error('Invalid credential reference'),
  });
  if (input.kind === 'none') return { kind: 'none' };
  if (
    input.kind !== 'api-key' ||
    typeof input.reference !== 'string' ||
    !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(input.reference)
  )
    return yield* Effect.fail(new Error('Invalid credential reference'));
  return { kind: 'api-key', reference: input.reference };
});
export const parseConfiguration = Effect.fnUntraced(function* (
  value: unknown,
): Effect.fn.Return<ReviewConfiguration, ConfigurationFailure> {
  let field = 'configuration';
  const checking = <A, Args extends unknown[]>(
    parser: (...args: Args) => A,
    ...args: Args
  ): Effect.Effect<A, ConfigurationFailure> =>
    Effect.try({
      try: () => parser(...args),
      catch: (error) =>
        error instanceof ConfigurationFailure ? error : new ConfigurationFailure('config-invalid-value', field),
    });
  return yield* Effect.gen(function* () {
    // Preserve known numeric paths before the generic JSON guard rejects non-finite numbers.
    const counts = Effect.fnUntraced(function* (
      candidate: unknown,
      defaults: Readonly<Record<string, unknown>>,
      prefix: string,
    ) {
      if (candidate === null || typeof candidate !== 'object') return;
      if (yield* checking(Array.isArray, candidate)) return;
      for (const [key, fallback] of Object.entries(defaults)) {
        if (typeof fallback !== 'number' && key !== 'timeout' && key !== 'timeoutIncrement') continue;
        const count: unknown = yield* checking(() =>
          Object.hasOwn(candidate, key) ? Reflect.get(candidate, key) : undefined,
        );
        if (typeof count === 'number' && !Number.isFinite(count))
          yield* configurationInteger(
            count,
            `${prefix}.${key}`,
            Number.MAX_SAFE_INTEGER,
            key === 'maxToolCalls' || key === 'maxToolCallsPerFile' || key === 'timeoutIncrement' ? 0 : 1,
          );
      }
    });
    const raw = yield* checking(object, value, code);
    yield* counts(yield* checking(() => raw.run), { ...DEFAULT_CONFIGURATION.run, maxToolCalls: 0 }, 'run');
    yield* counts(yield* checking(() => raw.review), DEFAULT_CONFIGURATION.review, 'review');
    yield* counts(yield* checking(() => raw.warmup), DEFAULT_CONFIGURATION.warmup, 'warmup');
    const rawModel: unknown = yield* checking(() => raw.model);
    if (rawModel !== null && typeof rawModel === 'object' && !(yield* checking(Array.isArray, rawModel))) {
      const controls: unknown = yield* checking(Reflect.get, rawModel, 'controls');
      yield* counts(controls, DEFAULT_BINDING_CONTROLS, 'model.controls');
      if (controls !== null && typeof controls === 'object' && !(yield* checking(Array.isArray, controls)))
        yield* counts(
          yield* checking(Reflect.get, controls, 'limits'),
          { ...DEFAULT_BINDING_CONTROLS.limits, toolTimeout: 1 },
          'model.controls.limits',
        );
    }
    const input = yield* checking(
      mergeDefaults,
      DEFAULT_CONFIGURATION,
      yield* checking(object, yield* checking(json, value, code), code),
    );
    yield* checking(
      keys,
      input,
      ['version', 'profile', 'outputMode', 'model', 'run', 'review', 'mcp', 'warmup'],
      code,
      ['version', 'profile', 'model', 'run', 'review', 'mcp', 'warmup'],
    );
    field = 'outputMode';
    const outputMode = input.outputMode;
    if (outputMode !== 'portable-json' && outputMode !== 'json-object')
      return yield* Effect.fail(new Error('Unsupported output mode'));
    if (input.version !== 1) return yield* Effect.fail(new ConfigurationFailure('config-invalid-value', 'version'));
    if (input.profile !== 'local')
      return yield* Effect.fail(new ConfigurationFailure('config-invalid-value', 'profile'));
    field = 'model';
    const model: ConfiguredBinding = yield* Effect.gen(function* () {
      const entry = yield* checking(
        mergeDefaults,
        { controls: DEFAULT_BINDING_CONTROLS },
        yield* checking(object, input.model, code),
      );
      yield* checking(
        keys,
        entry,
        ['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities', 'controls'],
        code,
      );
      const { controls: rawControls, credential: rawCredential, ...binding } = entry;
      field = 'model.credential';
      const credential = yield* credentialReference(rawCredential);
      field = 'model';
      const parsed = yield* checking(parseModelBinding, { ...binding, credential: { kind: 'none' } });
      if (parsed.driver !== 'openai' || !['openai-chat-completions', 'openai-responses'].includes(parsed.protocol))
        return yield* Effect.fail(new ConfigurationFailure('config-driver-unavailable', 'model.driver'));
      field = 'model.controls';
      const controls = yield* checking(object, rawControls, code);
      yield* checking(keys, controls, ['maxOutputTokens', 'limits', 'reasoning', 'temperature'], code, [
        'maxOutputTokens',
        'limits',
      ]);
      field = 'model.controls.limits';
      const limits = yield* checking(object, controls.limits, code);
      yield* checking(keys, limits, ['timeout', 'maxRequest', 'maxResponse', 'toolTimeout', 'maxToolResult'], code, [
        'timeout',
        'maxRequest',
        'maxResponse',
      ]);
      field = 'model.controls';
      const request = yield* checking(parseModelRequest, {
        ...controls,
        maxOutputTokens: yield* configurationInteger(
          controls.maxOutputTokens,
          'model.controls.maxOutputTokens',
          Number.MAX_SAFE_INTEGER,
        ),
        limits: {
          timeoutMs: yield* configurationInteger(
            limits.timeout,
            'model.controls.limits.timeout',
            Number.MAX_SAFE_INTEGER,
            1,
            'duration',
          ),
          maxRequestBytes: yield* configurationInteger(
            limits.maxRequest,
            'model.controls.limits.maxRequest',
            Number.MAX_SAFE_INTEGER,
            1,
            'bytes',
          ),
          maxResponseBytes: yield* configurationInteger(
            limits.maxResponse,
            'model.controls.limits.maxResponse',
            Number.MAX_SAFE_INTEGER,
            1,
            'bytes',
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
        return yield* Effect.fail(new ConfigurationFailure('config-unsupported-control', 'model.controls'));
      return {
        ...parsed,
        credential,
        controls: {
          maxOutputTokens: request.maxOutputTokens,
          limits: {
            ...request.limits,
            ...(limits.toolTimeout === undefined
              ? {}
              : {
                  toolTimeoutMs: yield* configurationInteger(
                    limits.toolTimeout,
                    'model.controls.limits.toolTimeout',
                    Number.MAX_SAFE_INTEGER,
                    1,
                    'duration',
                  ),
                }),
            ...(limits.maxToolResult === undefined
              ? {}
              : {
                  maxToolResultBytes: yield* configurationInteger(
                    limits.maxToolResult,
                    'model.controls.limits.maxToolResult',
                    Number.MAX_SAFE_INTEGER,
                    1,
                    'bytes',
                  ),
                }),
          },
          ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        },
      };
    });
    if (
      outputMode === 'json-object' &&
      (model.protocol !== 'openai-chat-completions' || model.capabilities.jsonObject !== true)
    )
      return yield* Effect.fail(new ConfigurationFailure('config-unsupported-control', 'outputMode'));
    field = 'run';
    const run = yield* checking(object, input.run, code);
    yield* checking(
      keys,
      run,
      ['timeout', 'maxModelCalls', 'maxToolCalls', 'maxOutputTokens', 'maxRequest', 'maxResponse', 'maxConversation'],
      code,
      Object.keys(DEFAULT_CONFIGURATION.run),
    );
    const limits: RunLimits = {
      timeoutMs: yield* configurationInteger(run.timeout, 'run.timeout', Number.MAX_SAFE_INTEGER, 1, 'duration'),
      maxModelCalls: yield* configurationInteger(run.maxModelCalls, 'run.maxModelCalls', Number.MAX_SAFE_INTEGER),
      ...(run.maxToolCalls === undefined
        ? {}
        : {
            maxToolCalls: yield* configurationInteger(run.maxToolCalls, 'run.maxToolCalls', Number.MAX_SAFE_INTEGER, 0),
          }),
      maxOutputTokens: yield* configurationInteger(run.maxOutputTokens, 'run.maxOutputTokens', Number.MAX_SAFE_INTEGER),
      maxRequestBytes: yield* configurationInteger(
        run.maxRequest,
        'run.maxRequest',
        Number.MAX_SAFE_INTEGER,
        1,
        'bytes',
      ),
      maxResponseBytes: yield* configurationInteger(
        run.maxResponse,
        'run.maxResponse',
        Number.MAX_SAFE_INTEGER,
        1,
        'bytes',
      ),
      maxConversationBytes: yield* configurationInteger(
        run.maxConversation,
        'run.maxConversation',
        Number.MAX_SAFE_INTEGER,
        1,
        'bytes',
      ),
    };
    if (model.controls.maxOutputTokens > limits.maxOutputTokens)
      return yield* Effect.fail(
        new ConfigurationFailure('config-token-budget-conflict', 'model.controls.maxOutputTokens', {
          minimum: 1,
          maximum: limits.maxOutputTokens,
          configured: model.controls.maxOutputTokens,
        }),
      );
    field = 'review';
    const review = yield* checking(object, input.review, code);
    yield* checking(
      keys,
      review,
      ['findingScope', 'concurrency', 'maxAttempts', 'maxToolCallsPerFile', 'timeoutIncrement'],
      code,
    );
    if (review.findingScope !== 'defects' && review.findingScope !== 'defects-and-risks')
      return yield* Effect.fail(new Error('Unknown finding scope'));
    field = 'mcp';
    if (!Array.isArray(input.mcp)) return yield* Effect.fail(new Error('Invalid MCP configuration'));
    const mcp: McpServerConfiguration[] = [];
    for (const [index, value] of input.mcp.entries()) {
      field = `mcp[${index}]`;
      mcp.push(yield* checking(parseMcpServer, value, 'local'));
    }
    field = 'mcp';
    if (new Set(mcp.map((server) => server.id)).size !== mcp.length)
      return yield* Effect.fail(new Error('Duplicate MCP connection'));
    for (const server of mcp)
      for (const reference of Object.values(server.transport.credentials))
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(reference))
          return yield* Effect.fail(new Error('Invalid tool credential reference'));
    field = 'warmup';
    const warmup = yield* checking(object, input.warmup, code);
    yield* checking(keys, warmup, ['components', 'indexing', 'maxToolCalls'], code);
    const { controls: warmupControls, ...warmupBinding } = model;
    const request = yield* snapshotWarmupRequest({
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
        concurrency: yield* configurationInteger(review.concurrency, 'review.concurrency', Number.MAX_SAFE_INTEGER),
        maxAttempts: yield* configurationInteger(review.maxAttempts, 'review.maxAttempts', Number.MAX_SAFE_INTEGER),
        maxToolCallsPerFile: yield* configurationInteger(
          review.maxToolCallsPerFile,
          'review.maxToolCallsPerFile',
          Number.MAX_SAFE_INTEGER,
          0,
        ),
        timeoutIncrementMs: yield* configurationInteger(
          review.timeoutIncrement,
          'review.timeoutIncrement',
          Number.MAX_SAFE_INTEGER,
          0,
          'duration',
        ),
      },
      mcp,
      warmup: {
        components: request.components,
        indexing: request.indexing,
        maxToolCalls: yield* configurationInteger(
          warmup.maxToolCalls,
          'warmup.maxToolCalls',
          Number.MAX_SAFE_INTEGER,
          0,
        ),
      },
      selectedCredentials: {},
    } satisfies ReviewConfiguration;
  }).pipe(
    Effect.mapError((error) =>
      error instanceof ConfigurationFailure ? error : new ConfigurationFailure('config-invalid-value', field),
    ),
  );
});

export const configurationPath = Effect.fnUntraced(function* (
  path: string | undefined,
  environment: NodeJS.ProcessEnv,
) {
  if (path !== undefined) {
    if (!isAbsolute(path))
      return yield* Effect.fail(new ConfigurationFailure('config-absolute-path-required', 'configuration.path'));
    return path;
  }
  const home = process.platform === 'win32' ? environment.USERPROFILE : environment.HOME;
  if (typeof home !== 'string' || !isAbsolute(home))
    return yield* Effect.fail(new ConfigurationFailure('config-home-unavailable', 'configuration.path'));
  return join(home, '.config', 'redline', 'redline.json');
});

/** Callers must resolve the path and enforce any repository exclusion before reading. */
export const readConfigurationDocument = Effect.fnUntraced(function* (path: string) {
  const raw = yield* readCapturedTextEffect(dirname(path), basename(path), 1048576);
  const stored: unknown = yield* Effect.try({
    try: () => JSON.parse(raw),
    catch: () => new ConfigurationFailure('config-json-invalid', 'configuration'),
  });
  const parsed = yield* parseConfiguration(stored);
  return { stored, parsed };
});

export function loadConfiguration(
  inputs: ConfigurationInputs,
): Effect.Effect<ReviewConfiguration, ConfigurationFailure | MissingConfigurationFile> {
  return Effect.gen(function* () {
    const selectedPath = yield* configurationPath(inputs.path, inputs.environment);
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
