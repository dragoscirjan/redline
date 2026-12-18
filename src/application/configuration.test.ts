import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Effect } from 'effect';
import { execaSync } from 'execa';
import { describe, expect, it } from 'vitest';
import { ModelBindingResolver } from '../model-runtime/bindings.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import { localConfiguration } from './configuration.fixture.ts';
import { parseConfiguration as parseConfigurationEffect, loadConfiguration } from './configuration.ts';
const parseConfiguration = (...args: Parameters<typeof parseConfigurationEffect>) =>
  Effect.runSync(parseConfigurationEffect(...args));

it('returns invalid configuration in the recoverable error channel without exposing input', () => {
  const result = Effect.runSync(Effect.result(parseConfigurationEffect(undefined)));
  expect(result).toMatchObject({ _tag: 'Failure', failure: { code: 'config-invalid-value', field: 'configuration' } });
});

type NativeConfiguration = ReturnType<typeof localConfiguration>;

it.each([
  ['run.timeout', (input: NativeConfiguration) => input.run, 'timeout'],
  ['review.concurrency', (input: NativeConfiguration) => input.review, 'concurrency'],
  ['model.controls', (input: NativeConfiguration) => input.model, 'controls'],
  ['model.controls.maxOutputTokens', (input: NativeConfiguration) => input.model.controls, 'maxOutputTokens'],
  ['model.controls.limits', (input: NativeConfiguration) => input.model.controls, 'limits'],
  ['model.controls.limits.timeout', (input: NativeConfiguration) => input.model.controls.limits, 'timeout'],
] as const)('keeps native preflight getter failures recoverable at %s', (_path, target, key) => {
  const input = localConfiguration();
  const privateMessage = 'private-native-getter-failure';
  Object.defineProperty(target(input), key, {
    enumerable: true,
    get() {
      throw new Error(privateMessage);
    },
  });
  const result = Effect.runSync(Effect.result(parseConfigurationEffect(input)));
  expect(result).toMatchObject({
    _tag: 'Failure',
    failure: { code: 'config-invalid-value', field: 'configuration', message: 'Invalid local review configuration' },
  });
  expect(JSON.stringify(result)).not.toContain(privateMessage);
});

it.each(['descriptor trap', 'revoked proxy'] as const)('keeps native preflight %s failures recoverable', (kind) => {
  const input = localConfiguration();
  const privateMessage = 'private-native-proxy-failure';
  if (kind === 'descriptor trap') {
    input.run = new Proxy(input.run, {
      getOwnPropertyDescriptor() {
        throw new Error(privateMessage);
      },
    });
  } else {
    const { proxy, revoke } = Proxy.revocable(input.run, {});
    input.run = proxy;
    revoke();
  }
  const result = Effect.runSync(Effect.result(parseConfigurationEffect(input)));
  expect(result).toMatchObject({
    _tag: 'Failure',
    failure: { code: 'config-invalid-value', field: 'configuration', message: 'Invalid local review configuration' },
  });
  expect(JSON.stringify(result)).not.toContain(privateMessage);
});

it('retains the first numeric range diagnostic before inspecting later native getters', () => {
  const input = localConfiguration();
  input.run.timeout = Number.POSITIVE_INFINITY;
  Object.defineProperty(input.review, 'concurrency', {
    enumerable: true,
    get() {
      throw new Error('later-native-getter-failure');
    },
  });
  const result = Effect.runSync(Effect.result(parseConfigurationEffect(input)));
  expect(result).toMatchObject({
    _tag: 'Failure',
    failure: {
      code: 'config-value-out-of-range',
      field: 'run.timeout',
      range: { minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    },
  });
});

describe('trusted local configuration', () => {
  it('defaults each file and warmup to independent tool allowances without a global count cap', () => {
    const parsed = parseConfiguration({ model: localConfiguration().model });
    expect(parsed.review).toMatchObject({ maxToolCallsPerFile: 100 });
    expect(parsed.warmup).toMatchObject({ maxToolCalls: 100 });
    expect(parsed.run).not.toHaveProperty('maxToolCalls');
  });

  it.each([0, 50, '1k'])('rejects the removed run.maxToolCalls setting %s', (maxToolCalls) => {
    const result = Effect.runSync(
      Effect.result(parseConfigurationEffect({ model: localConfiguration().model, run: { maxToolCalls } })),
    );
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { code: 'config-invalid-value', field: 'run' },
    });
  });

  it.each([
    ['review', 'maxToolCallsPerFile'],
    ['warmup', 'maxToolCalls'],
  ] as const)('reports nonfinite tool counts at %s.%s with a zero minimum', (group, key) => {
    for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const result = Effect.runSync(
        Effect.result(parseConfigurationEffect({ model: localConfiguration().model, [group]: { [key]: value } })),
      );
      expect(result).toMatchObject({
        _tag: 'Failure',
        failure: {
          code: 'config-value-out-of-range',
          field: `${group}.${key}`,
          range: { minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        },
      });
    }
  });

  it.each([
    ['review', 'maxToolCallsPerFile'],
    ['warmup', 'maxToolCalls'],
  ] as const)('accepts zero and rejects malformed local counts at %s.%s', (group, key) => {
    const zero = parseConfiguration({ model: localConfiguration().model, [group]: { [key]: '0k' } });
    expect(Reflect.get(zero[group], key)).toBe(0);
    for (const value of [null, -1, 0.1, Number.MAX_SAFE_INTEGER + 1, '1k calls']) {
      expect(
        Effect.runSync(
          Effect.result(parseConfigurationEffect({ model: localConfiguration().model, [group]: { [key]: value } })),
        ),
      ).toMatchObject({
        _tag: 'Failure',
        failure: { field: `${group}.${key}` },
      });
    }
  });

  it('parses independent local tool-count overrides', () => {
    const parsed = parseConfiguration({
      model: localConfiguration().model,
      review: { maxToolCallsPerFile: '1k' },
      warmup: { maxToolCalls: 0 },
    });
    expect(parsed.run).not.toHaveProperty('maxToolCalls');
    expect(parsed.review.maxToolCallsPerFile).toBe(1000);
    expect(parsed.warmup.maxToolCalls).toBe(0);
  });

  it.each([
    ['run', 'timeout', 1],
    ['review', 'timeoutIncrement', 0],
  ] as const)('retains numeric range diagnostics for %s.%s with readable defaults', (group, key, minimum) => {
    for (const value of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const result = Effect.runSync(
        Effect.result(parseConfigurationEffect({ model: localConfiguration().model, [group]: { [key]: value } })),
      );
      expect(result).toMatchObject({
        _tag: 'Failure',
        failure: {
          code: 'config-value-out-of-range',
          field: `${group}.${key}`,
          range: { minimum, maximum: Number.MAX_SAFE_INTEGER },
        },
      });
    }
  });

  it('normalizes readable durations under suffix-free configuration keys', () => {
    const parsed = parseConfiguration({
      model: { ...localConfiguration().model, controls: { limits: { timeout: '30s' } } },
      run: { timeout: '2m' },
      review: { timeoutIncrement: '1s' },
    });
    expect(parsed.run.timeoutMs).toBe(120000);
    expect(parsed.model.controls.limits.timeoutMs).toBe(30000);
    expect(parsed.review.timeoutIncrementMs).toBe(1000);
  });

  it('distinguishes decimal and binary byte sizes under suffix-free keys', () => {
    const parsed = parseConfiguration({
      model: {
        ...localConfiguration().model,
        controls: { limits: { maxRequest: '1MB', maxResponse: '1MiB', maxToolResult: '2KiB' } },
      },
      run: { maxRequest: '16MiB', maxResponse: '16MB', maxConversation: '2MiB' },
    });
    expect(parsed.run).toMatchObject({
      maxRequestBytes: 16777216,
      maxResponseBytes: 16000000,
      maxConversationBytes: 2097152,
    });
    expect(parsed.model.controls.limits).toMatchObject({
      maxRequestBytes: 1000000,
      maxResponseBytes: 1048576,
      maxToolResultBytes: 2048,
    });
  });

  it('normalizes decimal counts without interpreting million as milli or minutes', () => {
    const parsed = parseConfiguration({
      model: { ...localConfiguration().model, controls: { maxOutputTokens: '1m' } },
      run: { maxModelCalls: '1K', maxOutputTokens: '2M' },
      review: { concurrency: '1k', maxAttempts: '1.5k' },
    });
    expect(parsed.model.controls.maxOutputTokens).toBe(1000000);
    expect(parsed.run).toMatchObject({ maxModelCalls: 1000, maxOutputTokens: 2000000 });
    expect(parsed.review).toMatchObject({ concurrency: 1000, maxAttempts: 1500 });
  });

  it.each([
    { run: { timeoutMs: 120000 } },
    { run: { maxRequestBytes: 16777216 } },
    { run: { maxResponseBytes: 16777216 } },
    { run: { maxConversationBytes: 2097152 } },
    { review: { timeoutIncrementMs: 1000 } },
    ...['timeoutMs', 'maxRequestBytes', 'maxResponseBytes', 'toolTimeoutMs', 'maxToolResultBytes'].map((key) => ({
      model: { ...localConfiguration().model, controls: { limits: { [key]: 1000 } } },
    })),
  ])('rejects removed unit-suffixed configuration keys, case %#', (override) => {
    expect(() => parseConfiguration({ model: { ...localConfiguration().model, controls: {} }, ...override })).toThrow(
      'Invalid local review configuration',
    );
  });

  it.each([
    ['timeout', 'not-a-duration'],
    ['timeout', '0s'],
    ['timeout', '-1s'],
    ['timeout', '0.1ms'],
    ['timeout', '1e100s'],
    ['maxRequest', '16Mb'],
    ['maxRequest', '1GiB junk'],
    ['maxRequest', '2m'],
    ['maxRequest', '0.1B'],
    ['maxRequest', '9007199254740992B'],
    ['maxModelCalls', '1MiB'],
    ['maxModelCalls', '1k calls'],
    ['maxModelCalls', '0.1'],
    ['maxModelCalls', '-1k'],
    ['maxModelCalls', '1q'],
    ['maxOutputTokens', '10000t'],
    ['maxOutputTokens', '9007199254740992'],
  ])('rejects invalid normalized run.%s quantity %s', (key, value) => {
    const result = Effect.runSync(
      Effect.result(
        parseConfigurationEffect({
          model: { ...localConfiguration().model, controls: {} },
          run: { [key]: value },
        }),
      ),
    );
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { code: 'config-value-out-of-range', field: `run.${key}` },
    });
  });

  it.each([
    ['b', 1000000000],
    ['B', 1000000000],
    ['g', 1000000000],
    ['G', 1000000000],
    ['t', 1000000000000],
    ['T', 1000000000000],
  ])('accepts the documented count suffix %s', (suffix, expected) => {
    expect(
      parseConfiguration({
        model: { ...localConfiguration().model, controls: {} },
        review: { maxToolCallsPerFile: `1${suffix}` },
      }).review.maxToolCallsPerFile,
    ).toBe(expected);
  });

  it('keeps normalized budget conflicts and compatibility inputs explicit', () => {
    expect(() =>
      parseConfiguration({
        model: { ...localConfiguration().model, controls: { maxOutputTokens: '5k' } },
        run: { maxOutputTokens: '4k' },
      }),
    ).toThrow('Invalid local review configuration');
    const parsed = parseConfiguration({
      model: { ...localConfiguration().model, controls: { limits: { toolTimeout: '1.5s', maxToolResult: '0.5KiB' } } },
      run: { timeout: '1m30s' },
      review: { timeoutIncrement: '0s' },
    });
    expect(parsed.run.timeoutMs).toBe(90000);
    expect(parsed.model.controls.limits).toMatchObject({ toolTimeoutMs: 1500, maxToolResultBytes: 512 });
    expect(parsed.review.timeoutIncrementMs).toBe(0);
  });

  it('does not reinterpret strings belonging to tools or other model controls', () => {
    const operation = {
      call: {
        kind: 'mcp',
        connectionId: 'private',
        name: 'probe',
        arguments: { timeout: '2m', size: '1MiB', count: '1k' },
      },
      resultSchema: { type: 'object' },
    };
    const parsed = parseConfiguration({
      model: { ...localConfiguration().model, controls: {} },
      warmup: { components: { private: operation } },
    });
    expect(parsed.warmup.components.private).toEqual(operation);
    expect(() =>
      parseConfiguration({ model: { ...localConfiguration().model, controls: { temperature: '1' } } }),
    ).toThrow('Invalid local review configuration');
  });

  it('accepts one model for every review phase without role selection', () => {
    const model = localConfiguration().model;
    const parsed = parseConfiguration({ model });
    expect(parsed.model).toMatchObject({
      ...model,
      controls: {
        maxOutputTokens: 100,
        limits: {
          timeoutMs: 2000,
          maxRequestBytes: 200000,
          maxResponseBytes: 200000,
          toolTimeoutMs: 2000,
          maxToolResultBytes: 20000,
        },
      },
    });
    expect(parsed).not.toHaveProperty('bindings');
    expect(parsed).not.toHaveProperty('roles');
  });

  it('accepts generic diagnostic component labels without enabling indexing', () => {
    const components = {
      'private.fastcode': {
        call: { kind: 'mcp', connectionId: 'private-index', name: 'observe', arguments: {} },
        resultSchema: { type: 'object' },
      },
      'another-tool': null,
    };
    expect(parseConfiguration({ model: localConfiguration().model, warmup: { components } }).warmup).toEqual({
      components,
      indexing: { mode: 'disabled' },
      maxToolCalls: 100,
    });
  });

  it.each([
    ['a-b', 'a_b'],
    ['a.b', 'a-b'],
    ['context_mode'],
    ['a'.repeat(59), '111bb261277afd65f0744b247cd3e47d386d71563d0ed995517807d5eb'],
  ])('rejects diagnostic labels with colliding native probe aliases: %j', (...labels) => {
    const components = Object.fromEntries(labels.map((label) => [label, null]));
    expect(() => parseConfiguration({ model: localConfiguration().model, warmup: { components } })).toThrow(
      'Invalid local review configuration',
    );
  });

  it.each(['', 'with space', 'path/name', 'a'.repeat(129)])(
    'rejects invalid configured provider and component names: %j',
    (label) => {
      const model = localConfiguration().model;
      const operation = {
        call: { kind: 'mcp', connectionId: 'private-index', name: 'observe', arguments: {} },
        resultSchema: { type: 'object' },
      };
      expect(() =>
        parseConfiguration({
          model,
          warmup: {
            indexing: {
              mode: 'selected',
              provider: label,
              required: false,
              probe: operation,
              indexOrReuse: operation,
              query: operation,
            },
          },
        }),
      ).toThrow('Invalid local review configuration');
      expect(() => parseConfiguration({ model, warmup: { components: { [label]: null } } })).toThrow(
        'Invalid local review configuration',
      );
    },
  );

  it.each(['fastcode', 'cgc', 'gitnexus', 'A_0.-', 'a'.repeat(128)])(
    'accepts explicitly configured indexing provider %s',
    (provider) => {
      const operation = {
        call: { kind: 'mcp', connectionId: 'private-index', name: 'observe', arguments: {} },
        resultSchema: { type: 'object' },
      };
      const indexing = {
        mode: 'selected',
        provider,
        required: false,
        probe: operation,
        indexOrReuse: operation,
        query: operation,
      };
      const parsed = parseConfiguration({ model: localConfiguration().model, warmup: { indexing } });
      expect(parsed.warmup).toEqual({ components: {}, indexing, maxToolCalls: 100 });
      expect(parsed.mcp).toEqual([]);
    },
  );

  it('accepts configurations generated for every synthetic container scenario', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-container-config-'));
    try {
      const fixture = fileURLToPath(new URL('../../containers/acceptance.fixture.mjs', import.meta.url));
      execaSync(process.execPath, [fixture, 'prepare', root], {
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        extendEnv: false,
        timeout: 10000,
      });
      const directory = join(root, 'configuration');
      const scenarios = (await readdir(directory)).filter((name) => name !== 'identity.json');
      expect(scenarios).toHaveLength(10);
      for (const scenario of scenarios) {
        const input = JSON.parse(await readFile(join(directory, scenario), 'utf8'));
        expect(parseConfiguration(input).model).toMatchObject({
          id: 'candidate',
          model: 'synthetic-model',
          protocol: scenario === 'responses.json' ? 'openai-responses' : 'openai-chat-completions',
          credential: { kind: 'api-key', reference: 'FIXTURE_MODEL_KEY' },
          controls: { reasoning: { effort: 'high' }, maxOutputTokens: 4096 },
        });
        expect(input).not.toHaveProperty('bindings');
        expect(input).not.toHaveProperty('roles');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fills omitted sections and binding controls with the documented defaults', () => {
    const binding = { ...localConfiguration().model };
    Reflect.deleteProperty(binding, 'controls');
    const parsed = parseConfiguration({ model: binding });
    expect(parsed).toMatchObject({
      version: 1,
      profile: 'local',
      outputMode: 'portable-json',
      run: {
        timeoutMs: 1200000,
        maxModelCalls: 20,
        maxOutputTokens: 20000,
        maxRequestBytes: 16777216,
        maxResponseBytes: 16777216,
        maxConversationBytes: 2097152,
      },
      review: {
        findingScope: 'defects',
        concurrency: 1,
        maxAttempts: 2,
        maxToolCallsPerFile: 100,
        timeoutIncrementMs: 300000,
      },
      mcp: [],
      warmup: { components: {}, indexing: { mode: 'disabled' }, maxToolCalls: 100 },
      selectedCredentials: {},
    });
    expect(parsed.model.id).toBe(binding.id);
    expect(parsed.model.controls).toEqual({
      maxOutputTokens: 4096,
      limits: { timeoutMs: 30000, maxRequestBytes: 1048576, maxResponseBytes: 1048576 },
    });
    expect(parsed.model.credential).toEqual(binding.credential);
  });

  it('retains the field and numeric range for overflowing JSON counts', () => {
    const config = localConfiguration();
    const input = { ...config, run: { ...config.run, ...JSON.parse('{"maxOutputTokens":1e400}') } };
    let rejected: unknown;
    try {
      parseConfiguration(input);
    } catch (error) {
      rejected = error;
    }
    expect(rejected).toMatchObject({
      code: 'config-value-out-of-range',
      field: 'run.maxOutputTokens',
      range: { minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    });
    expect(rejected).not.toHaveProperty('range.configured');
  });
  it('merges nested overrides while preserving zero values and selected reasoning', () => {
    const config = localConfiguration();
    const input = {
      model: {
        ...config.model,
        controls: { limits: { timeout: 3000000 }, reasoning: { effort: 'high' } },
      },
      review: { maxToolCallsPerFile: 0, timeoutIncrement: 0 },
      warmup: { indexing: {} },
    };
    const before = JSON.stringify(input);
    const parsed = parseConfiguration(input);
    expect(parsed.run).toMatchObject({ timeoutMs: 1200000, maxOutputTokens: 20000 });
    expect(parsed.review).toEqual({
      findingScope: 'defects',
      concurrency: 1,
      maxAttempts: 2,
      maxToolCallsPerFile: 0,
      timeoutIncrementMs: 0,
    });
    expect(parsed.model.controls).toEqual({
      maxOutputTokens: 4096,
      limits: { timeoutMs: 3000000, maxRequestBytes: 1048576, maxResponseBytes: 1048576 },
      reasoning: { effort: 'high' },
    });
    expect(parsed.warmup).toEqual({ components: {}, indexing: { mode: 'disabled' }, maxToolCalls: 100 });
    expect(JSON.stringify(input)).toBe(before);
  });

  it.each([
    { version: null },
    { profile: false },
    { run: null },
    { run: [] },
    { run: { timeout: 0 } },
    { run: { timeout: null } },
    { run: { unknown: 1 } },
    { review: false },
    { review: { concurrency: '1x' } },
    { review: { maxAttempts: -1 } },
    { warmup: null },
    { warmup: { indexing: [] } },
    { warmup: { indexing: { unknown: true } } },
    { mcp: {} },
    JSON.parse('{"run":{"__proto__":{"timeout":1}}}'),
    JSON.parse('{"warmup":{"constructor":{"prototype":{"polluted":true}}}}'),
  ])('does not replace invalid values or unknown settings with defaults: %j', (override) => {
    const { model } = localConfiguration();
    expect(() => parseConfiguration({ model, ...override })).toThrow('Invalid local review configuration');
  });

  it.each([
    {},
    { ...localConfiguration(), model: undefined },
    { ...localConfiguration(), model: null },
    { ...localConfiguration(), model: [] },
    { ...localConfiguration(), model: {} },
    { ...localConfiguration(), model: [localConfiguration().model, localConfiguration().model] },
    { ...localConfiguration(), model: { ...localConfiguration().model, credential: null } },
    { ...localConfiguration(), model: { ...localConfiguration().model, capabilities: null } },
    { ...localConfiguration(), model: { ...localConfiguration().model, controls: null } },
    { ...localConfiguration(), model: { ...localConfiguration().model, controls: { limits: null } } },
    { ...localConfiguration(), model: { ...localConfiguration().model, controls: { unknown: 1 } } },
    { ...localConfiguration(), model: { ...localConfiguration().model, controls: { maxOutputTokens: 0 } } },
  ])('does not supply missing model authority or repair invalid binding controls, case %#', (input) => {
    expect(() => parseConfiguration(input)).toThrow('Invalid local review configuration');
  });

  it('does not share mutable defaults between parsed configurations', () => {
    const { model } = localConfiguration();
    const minimal = { model: { ...model, controls: {} } };
    const parsed = parseConfiguration(minimal);
    Reflect.set(parsed.run, 'timeoutMs', 1);
    Reflect.set(parsed.model.controls.limits, 'timeoutMs', 1);
    Reflect.set(parsed.warmup.components, 'unknown', {});
    const next = parseConfiguration(minimal);
    expect(next.run.timeoutMs).toBe(1200000);
    expect(next.model.controls.limits.timeoutMs).toBe(30000);
    expect(next.warmup.components).toEqual({});
  });

  it('preserves owner-selected execution limits above the former software ceilings', () => {
    const config = localConfiguration();
    Object.assign(config.model.controls.limits, {
      timeout: 3000000,
      maxRequest: 2 ** 34,
      maxResponse: 2 ** 34,
    });
    Object.assign(config.run, {
      timeout: 3_000_000_000,
      maxModelCalls: 1_000_000,
      maxOutputTokens: 10_000_000,
      maxRequest: 2 ** 40,
      maxResponse: 2 ** 40,
      maxConversation: 2 ** 34,
    });
    Object.assign(config.review, { concurrency: 32, maxAttempts: 32, timeoutIncrement: 3000000 });
    const parsed = parseConfiguration(config);
    expect(parsed.run).toEqual({
      timeoutMs: 3000000000,
      maxModelCalls: 1000000,
      maxOutputTokens: 10000000,
      maxRequestBytes: 1099511627776,
      maxResponseBytes: 1099511627776,
      maxConversationBytes: 17179869184,
    });
    expect(parsed.review).toEqual({
      findingScope: 'defects',
      concurrency: 32,
      maxAttempts: 32,
      maxToolCallsPerFile: 100,
      timeoutIncrementMs: 3000000,
    });
    expect(parsed.model.controls.limits).toMatchObject({
      timeoutMs: 3000000,
      maxRequestBytes: 17179869184,
      maxResponseBytes: 17179869184,
    });
  });

  it('accepts the documented configuration example without credentials or network calls', async () => {
    const page = await readFile(new URL('../../docs/get-started/configuration.md', import.meta.url), 'utf8');
    const example = /```json\n([\s\S]*?)\n```/u.exec(page)?.[1];
    expect(example).toBeDefined();
    expect(parseConfiguration(JSON.parse(example ?? ''))).toMatchObject({
      profile: 'local',
      model: { id: 'local-review' },
      review: { findingScope: 'defects' },
    });
  });

  it('defaults to portable output and accepts explicitly declared Chat JSON-object output', () => {
    const config = localConfiguration();
    expect(parseConfiguration(config).outputMode).toBe('portable-json');
    expect(
      parseConfiguration({
        ...config,
        outputMode: 'json-object',
        model: {
          ...config.model,
          capabilities: { ...config.model.capabilities, jsonObject: true },
        },
      }).outputMode,
    ).toBe('json-object');
  });

  it('requires JSON-object support in the single configured model', () => {
    const config = localConfiguration();
    expect(() => parseConfiguration({ ...config, outputMode: 'json-object' })).toThrow(
      'Invalid local review configuration',
    );
  });

  it.each([
    { roles: { warmup: 'review', review: 'review' } },
    { bindings: [localConfiguration().model] },
    { bindings: [localConfiguration().model, { ...localConfiguration().model, id: 'other' }] },
    { roles: { warmup: 'review', review: 'other' }, bindings: [localConfiguration().model] },
  ])('rejects legacy model lists and phase selection without choosing a model: %j', (legacy) => {
    expect(() => parseConfiguration({ ...localConfiguration(), ...legacy })).toThrow(
      'Invalid local review configuration',
    );
  });

  it.each([undefined, null, false, 'true', 'responses'])(
    'rejects undeclared, invalid or non-Chat JSON-object capability case %#',
    (capability) => {
      const config = localConfiguration();
      expect(() =>
        parseConfiguration({
          ...config,
          outputMode: 'json-object',
          model: {
            ...config.model,
            protocol: capability === 'responses' ? 'openai-responses' : config.model.protocol,
            capabilities: {
              ...config.model.capabilities,
              ...(capability === undefined ? {} : { jsonObject: capability === 'responses' ? true : capability }),
            },
          },
        }),
      ).toThrow('Invalid local review configuration');
    },
  );

  it.each([null, 'strict-json', 'text', 'json_object'])(
    'rejects an unsupported local profile output mode: %s',
    (outputMode) => {
      expect(() => parseConfiguration({ ...localConfiguration(), outputMode })).toThrow(
        'Invalid local review configuration',
      );
    },
  );

  it.each([
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, unexpected: true }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, profile: 'untrusted-ci' }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, run: undefined }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, bindings: [] }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, roles: { warmup: 'review', review: 'missing' } }),
    (config: ReturnType<typeof localConfiguration>) => ({
      ...config,
      model: { ...config.model, driver: 'anthropic', protocol: 'anthropic-messages' },
    }),
    (config: ReturnType<typeof localConfiguration>) => ({
      ...config,
      model: { ...config.model, credential: { kind: 'api-key', value: 'literal' } },
    }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, review: { ...config.review, concurrency: 0 } }),
    (config: ReturnType<typeof localConfiguration>) => ({
      ...config,
      review: { ...config.review, maxToolCallsPerFile: -1 },
    }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, warmup: { ...config.warmup, extra: true } }),
  ])('rejects unknown, unavailable or invalid trusted settings %#', (change) => {
    expect(() => parseConfiguration(change(localConfiguration()))).toThrow('Invalid local review configuration');
  });

  it.each([false, true])('loads external configuration and selected references with minimal=%s', async (minimal) => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-'));
    try {
      const repository = join(root, 'repository');
      await mkdir(repository);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const nested = join(repository, 'src');
      await mkdir(nested);
      const path = join(root, 'review.json');
      const configuration = localConfiguration();
      await writeFile(
        path,
        JSON.stringify(
          minimal
            ? {
                model: { ...configuration.model, controls: {} },
              }
            : configuration,
        ),
      );
      const loaded = await Effect.runPromise(
        loadConfiguration({
          path,
          repository: nested,
          environment: {
            PATH: process.env.PATH,
            SELECTED_MODEL_KEY: 'synthetic-selected-token',
            UNRELATED_KEY: 'must-not-be-selected',
          },
        }),
      );
      expect(loaded.selectedCredentials).toEqual({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
      expect(loaded.run.timeoutMs).toBe(minimal ? 1200000 : configuration.run.timeout);
      expect(loaded.review.timeoutIncrementMs).toBe(minimal ? 300000 : configuration.review.timeoutIncrement);
      expect(loaded.model.controls.maxOutputTokens).toBe(minimal ? 4096 : configuration.model.controls.maxOutputTokens);
      const inside = join(repository, 'review.json');
      await writeFile(inside, JSON.stringify(localConfiguration()));
      await expect(Effect.runPromise(loadConfiguration({ path: inside, repository, environment: {} }))).rejects.toThrow(
        'configuration',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([false, true])('selects private redline.json with explicit override=%s', async (explicit) => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-default-'));
    try {
      const repository = join(root, 'repository');
      const settings = join(root, '.config/redline');
      await Promise.all([mkdir(repository), mkdir(settings, { recursive: true })]);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const configuration = localConfiguration();
      const override = join(root, 'selected.json');
      await writeFile(
        join(settings, 'redline.json'),
        explicit ? 'invalid default JSON' : JSON.stringify(configuration),
      );
      await writeFile(override, JSON.stringify(configuration));
      const loaded = await Effect.runPromise(
        loadConfiguration({
          ...(explicit ? { path: override } : {}),
          repository,
          environment: {
            PATH: process.env.PATH,
            HOME: root,
            USERPROFILE: root,
            SELECTED_MODEL_KEY: 'synthetic-selected-token',
          },
        }),
      );
      expect(loaded.selectedCredentials).toEqual({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not fall back to valid defaults after an explicit configuration is missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-no-fallback-'));
    try {
      const repository = join(root, 'repository');
      const settings = join(root, '.config/redline');
      await Promise.all([mkdir(repository), mkdir(settings, { recursive: true })]);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      await writeFile(join(settings, 'redline.json'), JSON.stringify(localConfiguration()));
      await expect(
        Effect.runPromise(
          loadConfiguration({
            path: join(root, 'missing.json'),
            repository,
            environment: { PATH: process.env.PATH, HOME: root, USERPROFILE: root },
          }),
        ),
      ).rejects.toThrow('configuration file not found');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([false, true])('rejects a repository-owned default with symlink=%s', async (alias) => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-untrusted-default-'));
    try {
      const repository = join(root, 'repository');
      const settings = join(repository, '.config/redline');
      await mkdir(settings, { recursive: true });
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const actual = join(settings, 'redline.json');
      await writeFile(actual, JSON.stringify(localConfiguration()));
      if (alias) {
        await mkdir(join(root, '.config/redline'), { recursive: true });
        await symlink(actual, join(root, '.config/redline/redline.json'));
      }
      await expect(
        Effect.runPromise(
          loadConfiguration({
            repository,
            environment: {
              PATH: process.env.PATH,
              HOME: alias ? root : repository,
              USERPROFILE: alias ? root : repository,
            },
          }),
        ),
      ).rejects.toThrow('Invalid trusted review configuration');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['', 'relative-home'])('rejects an unusable home without selecting XDG configuration: %s', async (home) => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-no-xdg-'));
    try {
      const repository = join(root, 'repository');
      const settings = join(root, 'redline');
      await Promise.all([mkdir(repository), mkdir(settings)]);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      await writeFile(join(settings, 'redline.json'), JSON.stringify(localConfiguration()));
      await expect(
        Effect.runPromise(
          loadConfiguration({
            repository,
            environment: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: root },
          }),
        ),
      ).rejects.toThrow('Invalid trusted review configuration');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['directory', 'file'] as const)('loads external configuration through a symlinked %s', async (kind) => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-alias-'));
    try {
      const repository = join(root, 'repository');
      const settings = join(root, 'settings');
      await Promise.all([mkdir(repository), mkdir(settings)]);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const actual = join(settings, 'review.json');
      await writeFile(actual, JSON.stringify(localConfiguration()));
      const alias = join(root, 'alias');
      await symlink(kind === 'directory' ? settings : actual, alias, kind === 'directory' ? 'dir' : 'file');
      const loaded = await Effect.runPromise(
        loadConfiguration({
          path: kind === 'directory' ? join(alias, 'review.json') : alias,
          repository,
          environment: { PATH: process.env.PATH, SELECTED_MODEL_KEY: 'synthetic-selected-token' },
        }),
      );
      expect(loaded.selectedCredentials).toEqual({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('accepts the same stdio configuration when its executable and cwd are outside the repository', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-stdio-'));
    try {
      const repository = join(root, 'repository');
      await mkdir(repository);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const path = join(root, 'review.json');
      await writeFile(
        path,
        JSON.stringify({
          ...localConfiguration(),
          mcp: [
            {
              id: 'tool',
              required: true,
              tools: [],
              transport: {
                kind: 'stdio',
                executable: process.execPath,
                args: [],
                cwd: root,
                environment: {},
                credentials: {},
              },
            },
          ],
        }),
      );
      const loaded = await Effect.runPromise(
        loadConfiguration({
          path,
          repository,
          environment: { PATH: process.env.PATH, SELECTED_MODEL_KEY: 'synthetic-selected-token' },
        }),
      );
      expect(loaded.mcp).toMatchObject([
        { id: 'tool', transport: { kind: 'stdio', executable: process.execPath, cwd: root } },
      ]);
      expect(loaded.selectedCredentials).toEqual({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['configuration', 'executable', 'cwd'] as const)(
    'denies reviewed %s from a nested repository input before resolving credentials',
    async (kind) => {
      const root = await mkdtemp(join(tmpdir(), 'redline-config-boundary-'));
      try {
        const repository = join(root, 'repository');
        const nested = join(repository, 'src');
        await mkdir(nested, { recursive: true });
        execaSync('git', ['init', '--quiet', '--template=', repository]);
        const tool = join(repository, 'tool');
        await writeFile(tool, 'untrusted tool');
        const configuration = {
          ...localConfiguration(),
          mcp:
            kind === 'configuration'
              ? []
              : [
                  {
                    id: 'tool',
                    required: true,
                    tools: [],
                    transport: {
                      kind: 'stdio',
                      executable: kind === 'executable' ? tool : process.execPath,
                      args: [],
                      cwd: kind === 'cwd' ? repository : root,
                      environment: {},
                      credentials: {},
                    },
                  },
                ],
        };
        const path = join(kind === 'configuration' ? repository : root, 'review.json');
        await writeFile(path, JSON.stringify(configuration));
        let credentialReads = 0;
        const environment = {
          PATH: process.env.PATH,
          get SELECTED_MODEL_KEY(): string {
            credentialReads++;
            return 'synthetic-selected-token';
          },
        };
        await expect(Effect.runPromise(loadConfiguration({ path, repository: nested, environment }))).rejects.toThrow(
          'Invalid trusted review configuration',
        );
        expect(credentialReads).toBe(0);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it('excludes configuration under the actual Git worktree root rather than its metadata directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-worktree-'));
    try {
      const metadata = join(root, 'metadata');
      const repository = join(root, 'worktree');
      await mkdir(repository);
      execaSync('git', ['init', '--quiet', '--template=', metadata]);
      execaSync('git', ['-C', metadata, 'config', 'core.worktree', repository]);
      const path = join(repository, 'review.json');
      await writeFile(path, JSON.stringify(localConfiguration()));
      let credentialReads = 0;
      const environment = {
        PATH: process.env.PATH,
        get SELECTED_MODEL_KEY(): string {
          credentialReads++;
          return 'synthetic-selected-token';
        },
      };
      await expect(Effect.runPromise(loadConfiguration({ path, repository: metadata, environment }))).rejects.toThrow(
        'Invalid trusted review configuration',
      );
      expect(credentialReads).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('rejects credentialed remote HTTP before reading selected credential values', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-tls-'));
    try {
      const repository = join(root, 'repository');
      await mkdir(repository);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const path = join(root, 'review.json');
      await writeFile(
        path,
        JSON.stringify({
          ...localConfiguration(),
          mcp: [
            {
              id: 'remote',
              required: true,
              tools: [],
              transport: {
                kind: 'http',
                url: 'http://192.168.1.2/mcp',
                headers: {},
                credentials: { Authorization: 'TOOL_KEY' },
              },
            },
          ],
        }),
      );
      let reads = 0;
      const environment = {
        PATH: process.env.PATH,
        get SELECTED_MODEL_KEY(): string {
          reads++;
          return 'synthetic-selected-token';
        },
        get TOOL_KEY(): string {
          reads++;
          return 'synthetic-tool-token';
        },
      };
      await expect(Effect.runPromise(loadConfiguration({ path, repository, environment }))).rejects.toThrow(
        'Invalid trusted review configuration',
      );
      expect(reads).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('validates explicit groups without discovering credentials or substituting providers', async () => {
    const configuration = parseConfiguration(localConfiguration());
    const bindings = new ModelBindingResolver({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    const binding = await Effect.runPromise(bindings.resolve(configuration, [new OpenAiDriver()]));
    expect(binding.credential).toEqual({ kind: 'api-key', value: 'synthetic-selected-token' });
    expect(binding.protocol).toBe('openai-chat-completions');
  });
});
