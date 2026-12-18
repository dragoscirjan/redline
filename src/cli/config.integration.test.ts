import { mkdtemp, readFile, rm, writeFile, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Effect } from 'effect';
import { execa } from 'execa';
import { expect, it } from 'vitest';
import { parseConfiguration as parseConfigurationEffect } from '../application/configuration.ts';
const parseConfiguration = (...args: Parameters<typeof parseConfigurationEffect>) =>
  Effect.runSync(parseConfigurationEffect(...args));
import { reviewFixture } from '../application/review.fixture.ts';

const binary = fileURLToPath(new URL('../../bin/redline.mjs', import.meta.url));
async function run(home: string, args: string[], environment: NodeJS.ProcessEnv = {}) {
  return execa('bun', [binary, ...args], {
    env: { PATH: process.env.PATH, ...environment, HOME: home, USERPROFILE: home, REDLINE_ENV: 'bun' },
    extendEnv: false,
    reject: false,
    timeout: 6000,
  });
}

it('initializes a minimal no-auth default configuration without a running model', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-init-'));
  try {
    const result = await run(home, [
      'init',
      '--non-interactive',
      '--endpoint',
      'http://127.0.0.1:1/v1',
      '--model',
      'installed-local-model',
    ]);
    expect(result.exitCode).toBe(0);
    const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(Object.keys(stored)).toEqual(['model']);
    expect(stored.model).toMatchObject({
      driver: 'openai',
      protocol: 'openai-chat-completions',
      baseURL: 'http://127.0.0.1:1/v1',
      model: 'installed-local-model',
      credential: { kind: 'none' },
    });
    expect(parseConfiguration(stored).model.model).toBe('installed-local-model');
    const effective = await run(home, ['config', 'get']);
    expect(effective.exitCode).toBe(0);
    expect(JSON.parse(effective.stdout)).toMatchObject({
      run: { timeout: 7200000 },
      review: { concurrency: 4, maxToolCallsPerFile: 100 },
      warmup: { maxToolCalls: 100 },
      model: { controls: { maxOutputTokens: 100000, limits: { timeout: 300000 } } },
    });
    expect(JSON.parse(effective.stdout).run).toEqual({ timeout: 7200000, maxConversation: 8388608 });
    expect(JSON.parse(effective.stdout).run).not.toHaveProperty('maxToolCalls');
    const raw = await run(home, ['config', 'get', '--stored']);
    expect(raw.exitCode).toBe(0);
    expect(JSON.parse(raw.stdout)).toEqual(stored);
    const edit = await run(home, ['config', 'set', 'review.concurrency', '2']);
    expect(edit.exitCode).toBe(0);
    const updated = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(updated.review).toEqual({ concurrency: 2 });
    expect(updated).not.toHaveProperty('run');
    const after = await run(home, ['config', 'get', 'review.concurrency']);
    expect(JSON.parse(after.stdout)).toBe(2);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('round trips readable quantities through stored and effective suffix-free keys', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-readable-config-'));
  try {
    const init = await run(home, [
      'init',
      '--non-interactive',
      '--endpoint',
      'http://127.0.0.1:1/v1',
      '--model',
      'local',
    ]);
    expect(init.exitCode).toBe(0);
    for (const [key, notation, normalized] of [
      ['run.timeout', '2m', 120000],
      ['run.maxRequest', '16MiB', 16777216],
      ['model.controls.maxOutputTokens', '4k', 4000],
      ['model.controls.limits.timeout', '1m30s', 90000],
      ['run.maxModelCalls', '1k', 1000],
      ['run.maxOutputTokens', '200k', 200000],
      ['run.maxResponse', '64MiB', 67108864],
      ['review.maxToolCallsPerFile', '1k', 1000],
      ['warmup.maxToolCalls', '0k', 0],
    ] as const) {
      expect((await run(home, ['config', 'set', key, notation])).exitCode).toBe(0);
      const stored = await run(home, ['config', 'get', key, '--stored']);
      expect(stored.exitCode).toBe(0);
      expect(JSON.parse(stored.stdout)).toBe(notation);
      const effective = await run(home, ['config', 'get', key]);
      expect(effective.exitCode).toBe(0);
      expect(JSON.parse(effective.stdout)).toBe(normalized);
    }
    const effective = JSON.parse((await run(home, ['config', 'get'])).stdout);
    expect(effective.run).not.toHaveProperty('timeoutMs');
    expect(effective.run).not.toHaveProperty('maxRequestBytes');
    expect(effective.model.controls.limits).not.toHaveProperty('timeoutMs');
    const path = join(home, '.config/redline/redline.json');
    const before = await readFile(path, 'utf8');
    for (const [key, value] of [
      ['run.maxToolCalls', '0.05k'],
      ['review.timeoutIncrement', '0s'],
      ['model.controls.limits.toolTimeout', '1s'],
      ['model.controls.limits.maxToolResult', '1KiB'],
      ['run.timeoutMs', '120000'],
      ['run.maxRequest', '16Mb'],
      ['run.maxOutputTokens', '3k'],
    ] as const) {
      expect((await run(home, ['config', 'set', key, value])).exitCode).toBe(2);
      expect(await readFile(path, 'utf8')).toBe(before);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each([['init'], ['config', 'init']])(
  'never overwrites an existing target through %j',
  async (...prefix: string[]) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-init-existing-'));
    try {
      const path = join(home, 'existing.json');
      const bytes = 'malformed configuration must survive\n';
      await writeFile(path, bytes);
      const result = await run(home, [...prefix, '--config', path]);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain('warning');
      expect(await readFile(path, 'utf8')).toBe(bytes);
      expect((await readdir(home)).filter((name) => name.startsWith('.redline-'))).toEqual([]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('preserves both existing files and dangling symlinks during initialization', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-init-alias-'));
  try {
    const target = join(home, 'target.json');
    const alias = join(home, 'alias.json');
    await symlink(target, alias);
    const result = await run(home, ['init', '--config', alias]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('unchanged');
    await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('publishes only one complete configuration when initialization races', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-init-race-'));
  try {
    const path = join(home, 'config.json');
    const args = ['init', '--config', path, '--non-interactive', '--endpoint', 'http://127.0.0.1:1/v1', '--model'];
    const results = await Promise.all([run(home, [...args, 'first']), run(home, [...args, 'second'])]);
    expect(results.map((result) => result.exitCode)).toEqual([0, 0]);
    expect(results.filter((result) => result.stdout.includes('configuration created'))).toHaveLength(1);
    expect(results.filter((result) => result.stderr.includes('unchanged'))).toHaveLength(1);
    expect(['first', 'second']).toContain(parseConfiguration(JSON.parse(await readFile(path, 'utf8'))).model.model);
    expect((await readdir(home)).filter((name) => name.startsWith('.redline-'))).toEqual([]);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('inspects and edits credential references without resolving their values', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-config-credential-'));
  try {
    const init = await run(home, [
      'config',
      'init',
      '--non-interactive',
      '--endpoint',
      'http://127.0.0.1:1/v1',
      '--model',
      'private-model',
      '--auth',
      'api-key',
      '--credential-env',
      'UNAVAILABLE_SELECTED_KEY',
    ]);
    expect(init.exitCode).toBe(0);
    const read = await run(home, ['config', 'get', 'model.credential']);
    expect(read.exitCode).toBe(0);
    expect(JSON.parse(read.stdout)).toEqual({ kind: 'api-key', reference: 'UNAVAILABLE_SELECTED_KEY' });
    expect((await run(home, ['config', 'set', 'model.model', 'another-model'])).exitCode).toBe(0);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each([
  ['review.concurrency', '0'],
  ['unknown', 'true'],
  ['__proto__.polluted', 'true'],
  ['model.credential.value', 'synthetic-sensitive-input'],
  ['bindings.999.model', 'no'],
  ['model.controls.reasoning.effort', 'high'],
])('rejects invalid %s edits without changing bytes or echoing values', async (key, value) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-config-invalid-'));
  try {
    await run(home, ['init', '--non-interactive', '--endpoint', 'http://127.0.0.1:1/v1', '--model', 'local']);
    const path = join(home, '.config/redline/redline.json');
    const before = await readFile(path);
    const result = await run(home, ['config', 'set', key, value]);
    expect(result.exitCode).toBe(2);
    expect(result.stdout + result.stderr).not.toContain('synthetic-sensitive-input');
    expect(await readFile(path)).toEqual(before);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each(['bindings.length', 'bindings.01.model', 'selectedCredentials', 'review.unknown'])(
  'rejects non-setting read path %s',
  async (key) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-config-read-key-'));
    try {
      await run(home, ['init', '--non-interactive', '--endpoint', 'http://127.0.0.1:1/v1', '--model', 'local']);
      const result = await run(home, ['config', 'get', key]);
      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe('');
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('uses an explicitly selected file without creating or changing the default', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-config-selected-'));
  try {
    const path = join(home, 'selected.json');
    await run(home, [
      'init',
      '--config',
      path,
      '--non-interactive',
      '--endpoint',
      'http://127.0.0.1:1/v1',
      '--model',
      'local',
    ]);
    const result = await run(home, ['config', 'get', 'model.model', '--config', path]);
    expect(JSON.parse(result.stdout)).toBe('local');
    const missing = await run(home, ['config', 'get']);
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain('redline init');
    expect(missing.stderr).toContain('~/.config/redline/redline.json');
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each([
  [],
  ['init'],
  ['config'],
  ['config', 'init'],
  ['config', 'get'],
  ['config', 'set'],
  ['review'],
  ['status'],
  ['rpc'],
])('shows standalone help for %j without configuration or credentials', async (...command: string[]) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-help-'));
  try {
    const result = await run(home, [...command, '--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Usage:');
    expect(result.stderr).toBe('');
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each([['init'], ['config', 'init']])(
  'describes user choices without implementation-library details in %j help',
  async (...command: string[]) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-user-help-'));
    try {
      const result = await run(home, [...command, '--help']);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('--provider');
      expect(result.stdout).toContain('--protocol');
      expect(result.stdout).toContain('openai-chat-completions');
      expect(result.stdout).toContain('cloudflare-workers-ai');
      expect(result.stdout).toContain('unavailable');
      expect(result.stdout).not.toMatch(/pi-ai|earendil|\bSDK\b|\bengine\b|openai-completions|anthropic-messages/iu);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('explains every comparison and worktree choice in review help', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-choice-help-'));
  try {
    const help = (await run(home, ['review', '--help'])).stdout.replace(/\s+/gu, ' ');
    for (const explanation of [
      'direct compares',
      'merge-base compares',
      'staged snapshots',
      'unstaged compares',
      'all combines',
    ])
      expect(help).toContain(explanation);
    expect(help).toContain('no default');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each([
  ['openai', 'https://api.openai.com/v1', 'OPENAI_API_KEY'],
  ['openrouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY'],
])(
  'initializes hosted provider %s without requiring its endpoint or a credential value',
  async (provider, endpoint, reference) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-provider-'));
    try {
      const result = await run(home, ['init', '--provider', provider, '--model', 'chosen-model', '--non-interactive']);
      expect(result.exitCode).toBe(0);
      const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
      expect(stored.model).toMatchObject({
        provider,
        baseURL: endpoint,
        model: 'chosen-model',
        credential: { kind: 'api-key', reference },
      });
      expect(stored).not.toHaveProperty('roles');
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.each([
  ['deepseek', 'deepseek-flash', 'https://api.deepseek.com'],
  ['groq', 'custom-groq-model', 'https://api.groq.com/openai/v1'],
])('initializes SDK catalog provider %s without a manual URL or credential value', async (provider, model, baseURL) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-sdk-provider-'));
  try {
    const result = await run(home, ['init', '--provider', provider, '--model', model, '--non-interactive']);
    expect(result.exitCode).toBe(0);
    const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(stored.model).toMatchObject({
      driver: 'openai',
      provider,
      model,
      baseURL,
      credential: { kind: 'api-key', reference: 'REDLINE_MODEL_KEY' },
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('does not turn native provider metadata into new engine support', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-catalog-native-'));
  try {
    const result = await run(home, [
      'init',
      '--provider',
      'anthropic',
      '--model',
      'claude-example',
      '--non-interactive',
    ]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-provider-api-unavailable');
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('preserves explicit hosted proxy and credential reference overrides', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-provider-proxy-'));
  try {
    const result = await run(home, [
      'init',
      '--provider',
      'openrouter',
      '--endpoint',
      'http://127.0.0.1:1/v1',
      '--credential-env',
      'TRUSTED_GATEWAY_KEY',
      '--model',
      'chosen-model',
      '--non-interactive',
    ]);
    expect(result.exitCode).toBe(0);
    const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(stored.model).toMatchObject({
      provider: 'openrouter',
      baseURL: 'http://127.0.0.1:1/v1',
      credential: { kind: 'api-key', reference: 'TRUSTED_GATEWAY_KEY' },
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('rejects unresolved catalog connection templates in unattended setup without saving', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-template-'));
  try {
    const result = await run(home, [
      'init',
      '--non-interactive',
      '--provider',
      'cloudflare-workers-ai',
      '--model',
      'chosen-model',
    ]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-init-input-required');
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('accepts a complete endpoint override for an account-specific catalog connection', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-template-override-'));
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/example-account/ai/v1';
  try {
    const result = await run(home, [
      'init',
      '--non-interactive',
      '--provider',
      'cloudflare-workers-ai',
      '--model',
      'chosen-model',
      '--endpoint',
      endpoint,
    ]);
    expect(result.exitCode).toBe(0);
    const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(stored.model.baseURL).toBe(endpoint);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('requires an explicit local endpoint in unattended setup', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-provider-local-'));
  try {
    const result = await run(home, ['init', '--provider', 'local', '--model', 'chosen-model', '--non-interactive']);
    expect(result.exitCode).toBe(2);
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('leaves the default unchanged while editing another complete configuration', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-config-isolation-'));
  try {
    const args = ['init', '--non-interactive', '--endpoint', 'http://127.0.0.1:1/v1', '--model'];
    await run(home, [...args, 'default-model']);
    const defaultPath = join(home, '.config/redline/redline.json');
    const before = await readFile(defaultPath);
    const path = join(home, 'another.json');
    await run(home, [...args, 'another-model', '--config', path]);
    expect((await run(home, ['config', 'set', 'model.model', 'changed-model', '--config', path])).exitCode).toBe(0);
    expect(await readFile(defaultPath)).toEqual(before);
    const selected = await run(home, ['config', 'get', 'model.model', '--config', defaultPath, '--config', path]);
    expect(JSON.parse(selected.stdout)).toBe('changed-model');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('reviews through an initialized no-auth file using only its selected loopback endpoint', async () => {
  const fixture = await reviewFixture();
  try {
    const path = join(fixture.root, 'initialized.json');
    const binding = fixture.configuration.model;
    const init = await run(fixture.root, [
      'init',
      '--config',
      path,
      '--non-interactive',
      '--endpoint',
      binding.baseURL,
      '--model',
      binding.model,
      '--supports-tools',
    ]);
    expect(init.exitCode).toBe(0);
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.calls).toEqual([]);
    const read = await run(fixture.root, ['config', 'get', '--config', path]);
    const edit = await run(fixture.root, ['config', 'set', 'review.concurrency', '1', '--config', path]);
    expect([read.exitCode, edit.exitCode]).toEqual([0, 0]);
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.calls).toEqual([]);
    const review = await run(
      fixture.root,
      [
        'review',
        '--config',
        path,
        '--repository',
        fixture.repository,
        '--base',
        fixture.base,
        '--head',
        fixture.head,
        '--comparison',
        'direct',
        '--output',
        fixture.outputDirectory,
      ],
      fixture.environment,
    );
    expect(review.exitCode).toBe(0);
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).status).toBe(
      'completed',
    );
    expect(fixture.modelRequests.length).toBeGreaterThan(0);
    expect(fixture.authorizations.every((value) => value === undefined)).toBe(true);
  } finally {
    await fixture.close();
  }
});
