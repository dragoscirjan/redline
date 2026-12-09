import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { execaSync } from 'execa';
import { describe, expect, it } from 'vitest';
import { ModelBindings } from '../model-runtime/bindings.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import { localConfiguration } from './configuration.fixture.ts';
import { parseConfiguration, loadConfiguration } from './configuration.ts';

describe('trusted local configuration', () => {
  it('fills omitted sections and binding controls with the documented defaults', () => {
    const binding = { ...localConfiguration().bindings[0]! };
    Reflect.deleteProperty(binding, 'controls');
    const parsed = parseConfiguration({ bindings: [binding], roles: { warmup: binding.id, review: binding.id } });
    expect(parsed).toMatchObject({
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
      selectedCredentials: {},
    });
    expect(parsed.bindings).toHaveLength(1);
    expect(parsed.bindings[0]!.controls).toEqual({
      maxOutputTokens: 4096,
      limits: { timeoutMs: 30000, maxRequestBytes: 1048576, maxResponseBytes: 1048576 },
    });
    expect(parsed.bindings[0]!.credential).toEqual(binding.credential);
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
      bindings: config.bindings.map((binding) => ({
        ...binding,
        controls: { limits: { timeoutMs: 3000000 }, reasoning: { effort: 'high' } },
      })),
      roles: config.roles,
      run: { maxToolCalls: 0 },
      review: { timeoutIncrementMs: 0 },
      warmup: { indexing: {} },
    };
    const before = JSON.stringify(input);
    const parsed = parseConfiguration(input);
    expect(parsed.run).toMatchObject({ timeoutMs: 120000, maxToolCalls: 0, maxOutputTokens: 20000 });
    expect(parsed.review).toEqual({ findingScope: 'defects', concurrency: 1, maxAttempts: 2, timeoutIncrementMs: 0 });
    expect(parsed.bindings[0]!.controls).toEqual({
      maxOutputTokens: 4096,
      limits: { timeoutMs: 3000000, maxRequestBytes: 1048576, maxResponseBytes: 1048576 },
      reasoning: { effort: 'high' },
    });
    expect(parsed.warmup).toEqual({ components: {}, indexing: { mode: 'disabled' } });
    expect(JSON.stringify(input)).toBe(before);
  });

  it.each([
    { version: null },
    { profile: false },
    { run: null },
    { run: [] },
    { run: { timeoutMs: 0 } },
    { run: { timeoutMs: null } },
    { run: { unknown: 1 } },
    { review: false },
    { review: { concurrency: '1' } },
    { review: { maxAttempts: -1 } },
    { warmup: null },
    { warmup: { indexing: [] } },
    { warmup: { indexing: { unknown: true } } },
    { mcp: {} },
    JSON.parse('{"run":{"__proto__":{"timeoutMs":1}}}'),
    JSON.parse('{"warmup":{"constructor":{"prototype":{"polluted":true}}}}'),
  ])('does not replace invalid values or unknown settings with defaults: %j', (override) => {
    const { bindings, roles } = localConfiguration();
    expect(() => parseConfiguration({ bindings, roles, ...override })).toThrow('Invalid local review configuration');
  });

  it.each([
    {},
    { bindings: localConfiguration().bindings },
    { roles: localConfiguration().roles },
    { ...localConfiguration(), bindings: [] },
    { ...localConfiguration(), bindings: [{}] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], credential: null }] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], capabilities: null }] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], controls: null }] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], controls: { limits: null } }] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], controls: { unknown: 1 } }] },
    { ...localConfiguration(), bindings: [{ ...localConfiguration().bindings[0], controls: { maxOutputTokens: 0 } }] },
  ])('does not supply missing model authority or repair invalid binding controls, case %#', (input) => {
    expect(() => parseConfiguration(input)).toThrow('Invalid local review configuration');
  });

  it('does not share mutable defaults between parsed configurations', () => {
    const { bindings, roles } = localConfiguration();
    const minimal = { bindings: bindings.map((binding) => ({ ...binding, controls: {} })), roles };
    const parsed = parseConfiguration(minimal);
    Reflect.set(parsed.run, 'timeoutMs', 1);
    Reflect.set(parsed.bindings[0]!.controls.limits, 'timeoutMs', 1);
    Reflect.set(parsed.warmup.components, 'unknown', {});
    const next = parseConfiguration(minimal);
    expect(next.run.timeoutMs).toBe(120000);
    expect(next.bindings[0]!.controls.limits.timeoutMs).toBe(30000);
    expect(next.warmup.components).toEqual({});
  });

  it('preserves owner-selected execution limits above the former software ceilings', () => {
    const config = localConfiguration();
    Object.assign(config.bindings[0]!.controls.limits, {
      timeoutMs: 3000000,
      maxRequestBytes: 2 ** 34,
      maxResponseBytes: 2 ** 34,
    });
    Object.assign(config.run, {
      timeoutMs: 3_000_000_000,
      maxModelCalls: 1_000_000,
      maxToolCalls: 1_000_000,
      maxOutputTokens: 10_000_000,
      maxRequestBytes: 2 ** 40,
      maxResponseBytes: 2 ** 40,
      maxConversationBytes: 2 ** 34,
    });
    Object.assign(config.review, { concurrency: 32, maxAttempts: 32, timeoutIncrementMs: 3000000 });
    const parsed = parseConfiguration(config);
    expect(parsed.run).toEqual(config.run);
    expect(parsed.review).toEqual(config.review);
    expect(parsed.bindings[0]!.controls.limits).toEqual(config.bindings[0]!.controls.limits);
  });

  it('accepts the documented configuration example without credentials or network calls', async () => {
    const page = await readFile(new URL('../../docs/get-started/configuration.md', import.meta.url), 'utf8');
    const example = /```json\n([\s\S]*?)\n```/u.exec(page)?.[1];
    expect(example).toBeDefined();
    expect(parseConfiguration(JSON.parse(example ?? ''))).toMatchObject({
      profile: 'local',
      roles: { review: 'local-review' },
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
        bindings: config.bindings.map((binding) => ({
          ...binding,
          capabilities: { ...binding.capabilities, jsonObject: true },
        })),
      }).outputMode,
    ).toBe('json-object');
  });

  it.each(['warmup', 'review'] as const)('requires JSON-object support in the selected %s binding', (role) => {
    const config = localConfiguration();
    const binding = config.bindings[0]!;
    expect(() =>
      parseConfiguration({
        ...config,
        outputMode: 'json-object',
        bindings: [
          { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
          { ...binding, id: 'unsupported', capabilities: { ...binding.capabilities, jsonObject: false } },
        ],
        roles: { ...config.roles, [role]: 'unsupported' },
      }),
    ).toThrow('Invalid local review configuration');
  });

  it.each([undefined, null, false, 'true', 'responses'])(
    'rejects undeclared, invalid or non-Chat JSON-object capability case %#',
    (capability) => {
      const config = localConfiguration();
      expect(() =>
        parseConfiguration({
          ...config,
          outputMode: 'json-object',
          bindings: config.bindings.map((binding) => ({
            ...binding,
            protocol: capability === 'responses' ? 'openai-responses' : binding.protocol,
            capabilities: {
              ...binding.capabilities,
              ...(capability === undefined ? {} : { jsonObject: capability === 'responses' ? true : capability }),
            },
          })),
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
      bindings: [{ ...config.bindings[0], driver: 'anthropic', protocol: 'anthropic-messages' }],
    }),
    (config: ReturnType<typeof localConfiguration>) => ({
      ...config,
      bindings: [{ ...config.bindings[0], credential: { kind: 'api-key', value: 'literal' } }],
    }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, review: { ...config.review, concurrency: 0 } }),
    (config: ReturnType<typeof localConfiguration>) => ({ ...config, run: { ...config.run, maxToolCalls: -1 } }),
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
                bindings: configuration.bindings.map((binding) => ({ ...binding, controls: {} })),
                roles: configuration.roles,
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
      expect(loaded.run.timeoutMs).toBe(minimal ? 120000 : configuration.run.timeoutMs);
      expect(loaded.bindings[0]!.controls.maxOutputTokens).toBe(
        minimal ? 4096 : configuration.bindings[0]!.controls.maxOutputTokens,
      );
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
    const bindings = new ModelBindings({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    const binding = await Effect.runPromise(bindings.resolve('review', configuration, [new OpenAiDriver()]));
    expect(binding.credential).toEqual({ kind: 'api-key', value: 'synthetic-selected-token' });
    expect(binding.protocol).toBe('openai-chat-completions');
  });
});
