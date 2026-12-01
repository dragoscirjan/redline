import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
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
  it('accepts the documented configuration example without credentials or network calls', async () => {
    const page = await readFile(new URL('../../docs/index.md', import.meta.url), 'utf8');
    const example = /```json\n([\s\S]*?)\n```/u.exec(page)?.[1];
    expect(example).toBeDefined();
    expect(parseConfiguration(JSON.parse(example ?? ''))).toMatchObject({
      profile: 'local',
      roles: { review: 'local-review' },
      review: { findingScope: 'defects' },
    });
  });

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

  it('loads only explicit external configuration and selected environment references', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-config-'));
    try {
      const repository = join(root, 'repository');
      await mkdir(repository);
      execaSync('git', ['init', '--quiet', '--template=', repository]);
      const nested = join(repository, 'src');
      await mkdir(nested);
      const path = join(root, 'review.json');
      await writeFile(path, JSON.stringify(localConfiguration()));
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
      const inside = join(repository, 'review.json');
      await writeFile(inside, JSON.stringify(localConfiguration()));
      await expect(Effect.runPromise(loadConfiguration({ path: inside, repository, environment: {} }))).rejects.toThrow(
        'configuration',
      );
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

  it('validates explicit groups without discovering credentials or substituting providers', async () => {
    const configuration = parseConfiguration(localConfiguration());
    const bindings = new ModelBindings({ SELECTED_MODEL_KEY: 'synthetic-selected-token' });
    const binding = await Effect.runPromise(bindings.resolve('review', configuration, [new OpenAiDriver()]));
    expect(binding.credential).toEqual({ kind: 'api-key', value: 'synthetic-selected-token' });
    expect(binding.protocol).toBe('openai-chat-completions');
  });
});
