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
  try {
    const input = object(json(value, code), code);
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
    const outputMode = input.outputMode === undefined ? 'portable-json' : input.outputMode;
    if (outputMode !== 'portable-json' && outputMode !== 'json-object') throw new Error('Unsupported output mode');
    if (
      input.version !== 1 ||
      input.profile !== 'local' ||
      !Array.isArray(input.bindings) ||
      input.bindings.length < 1 ||
      input.bindings.length > 8
    )
      throw new Error('Invalid local configuration');
    const bindings = input.bindings.map((value): ConfiguredBinding => {
      const entry = object(value, code);
      keys(
        entry,
        ['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities', 'controls'],
        code,
      );
      const { controls: rawControls, credential: rawCredential, ...binding } = entry;
      const credential = credentialReference(rawCredential);
      const parsed = parseModelBinding({ ...binding, credential: { kind: 'none' } });
      if (parsed.driver !== 'openai' || !['openai-chat-completions', 'openai-responses'].includes(parsed.protocol))
        throw new Error('Unavailable model driver');
      const controls = object(rawControls, code);
      keys(controls, ['maxOutputTokens', 'limits', 'reasoning', 'temperature'], code, ['maxOutputTokens', 'limits']);
      const limits = object(controls.limits, code);
      keys(limits, ['timeoutMs', 'maxRequestBytes', 'maxResponseBytes', 'toolTimeoutMs', 'maxToolResultBytes'], code);
      const request = parseModelRequest({
        ...controls,
        limits: {
          timeoutMs: limits.timeoutMs,
          maxRequestBytes: limits.maxRequestBytes,
          maxResponseBytes: limits.maxResponseBytes,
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
        throw new Error('Unsupported binding control');
      return {
        ...parsed,
        credential,
        controls: {
          maxOutputTokens: request.maxOutputTokens,
          limits: {
            ...request.limits,
            toolTimeoutMs: integer(limits.toolTimeoutMs, code, 120000),
            maxToolResultBytes: integer(limits.maxToolResultBytes, code, 1048576),
          },
          ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        },
      };
    });
    if (new Set(bindings.map((binding) => binding.id)).size !== bindings.length) throw new Error('Duplicate binding');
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
      throw new Error('Unsupported selected JSON-object binding');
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
      timeoutMs: integer(run.timeoutMs, code, 2147483647),
      maxModelCalls: integer(run.maxModelCalls, code, 10000),
      maxToolCalls: integer(run.maxToolCalls, code, 10000, 0),
      maxOutputTokens: integer(run.maxOutputTokens, code, 100000000),
      maxRequestBytes: integer(run.maxRequestBytes, code, 1073741824),
      maxResponseBytes: integer(run.maxResponseBytes, code, 1073741824),
      maxConversationBytes: integer(run.maxConversationBytes, code, 16777216),
    };
    new RunBudget(limits);
    const review = object(input.review, code);
    keys(review, ['findingScope', 'concurrency', 'maxAttempts', 'timeoutIncrementMs'], code);
    if (review.findingScope !== 'defects' && review.findingScope !== 'defects-and-risks')
      throw new Error('Unknown finding scope');
    if (!Array.isArray(input.mcp) || input.mcp.length > 8) throw new Error('Invalid MCP configuration');
    const mcp = input.mcp.map((value) => parseMcpServer(value, 'local'));
    if (new Set(mcp.map((server) => server.id)).size !== mcp.length) throw new Error('Duplicate MCP connection');
    for (const server of mcp)
      for (const reference of Object.values(server.transport.credentials))
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(reference)) throw new Error('Invalid tool credential reference');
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
        concurrency: integer(review.concurrency, code, 8),
        maxAttempts: integer(review.maxAttempts, code, 5),
        timeoutIncrementMs: integer(review.timeoutIncrementMs, code, 120000, 0),
      },
      mcp,
      warmup: { components: request.components, indexing: request.indexing },
      selectedCredentials: {},
    };
  } catch {
    throw new Error('Invalid local review configuration');
  }
}

export function loadConfiguration(inputs: ConfigurationInputs): Effect.Effect<ReviewConfiguration, Error> {
  return Effect.tryPromise({
    try: async (signal) => {
      let selectedPath = inputs.path;
      if (selectedPath === undefined) {
        const home = process.platform === 'win32' ? inputs.environment.USERPROFILE : inputs.environment.HOME;
        if (typeof home !== 'string' || !isAbsolute(home)) throw new Error('Invalid home directory');
        selectedPath = join(home, '.config', 'redline', 'redline.json');
      }
      if (!isAbsolute(selectedPath) || !isAbsolute(inputs.repository)) throw new Error('Invalid paths');
      const repository = await repositoryRoot(inputs.repository, inputs.environment, signal);
      const within = (path: string): boolean => {
        const rel = relative(repository, path);
        return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
      };
      const path = await realpath(selectedPath).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw new MissingConfigurationFile();
        throw error;
      });
      if (within(path)) throw new Error('Repository configuration denied');
      const raw = await readCapturedText(dirname(path), basename(path), 1048576, signal);
      const parsed = parseConfiguration(JSON.parse(raw));
      const references = new Set<string>();
      for (const binding of parsed.bindings)
        if (Object.values(parsed.roles).includes(binding.id) && binding.credential.kind === 'api-key')
          references.add(binding.credential.reference);
      for (const server of parsed.mcp) {
        for (const reference of Object.values(server.transport.credentials)) references.add(reference);
        if (server.transport.kind === 'stdio') {
          if (within(await realpath(server.transport.executable)) || within(await realpath(server.transport.cwd)))
            throw new Error('Reviewed tool execution denied');
        }
      }
      const selectedCredentials = Object.fromEntries(
        [...references].map((reference) => {
          const value = inputs.environment[reference];
          if (typeof value !== 'string' || value === '' || value.length > 16384 || /[\r\n\0]/u.test(value))
            throw new Error('Selected credential unavailable');
          return [reference, value];
        }),
      );
      if (
        credentialRedactionValues(selectedCredentials).some((secret) =>
          ARTIFACT_LITERALS.some((literal) => literal.includes(secret)),
        )
      )
        throw new Error('Selected credentials are incompatible with artifact metadata');
      return { ...parsed, selectedCredentials: Object.freeze(selectedCredentials) };
    },
    catch: (error) =>
      error instanceof MissingConfigurationFile ? error : new Error('Invalid trusted review configuration'),
  });
}
export function validateOfflineProfile(_configuration: ReviewConfiguration): Effect.Effect<OfflineReadiness, Error> {
  return Effect.fail(new Error('Not implemented: offline profile'));
}
