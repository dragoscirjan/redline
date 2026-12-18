import { createHash } from 'node:crypto';
import { writeFile, readFile, readdir, symlink, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { clearLine, cursorTo, moveCursor } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Deferred, Effect, Exit } from 'effect';
import { execa } from 'execa';
import { expect, it, vi } from 'vitest';
import { reviewFixture } from '../application/review.fixture.ts';
import { finding } from '../review/report.fixture.ts';
import { cli, main } from './main.ts';

it('defers CLI parsing until execution and returns argument errors without starting a review', async () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    const program = cli(['review', '--repository', 'relative', '--base', 'HEAD'], {});
    expect(stderr).not.toHaveBeenCalled();
    for (let run = 1; run <= 2; run++) {
      expect(await Effect.runPromise(program)).toBe(2);
      expect(stderr).toHaveBeenCalledTimes(run);
      expect(stderr).toHaveBeenLastCalledWith(expect.stringContaining('field: --repository'));
    }
  } finally {
    stderr.mockRestore();
  }
});

async function command(
  fixture: Awaited<ReturnType<typeof reviewFixture>>,
  configuration: string | null = join(fixture.root, 'configuration.json'),
  worktree?: 'staged' | 'unstaged' | 'all',
) {
  if (configuration !== null) await writeFile(configuration, JSON.stringify(fixture.configuration));
  const binary = fileURLToPath(new URL('../../bin/redline.mjs', import.meta.url));
  return {
    args: [
      binary,
      'review',
      '--repository',
      fixture.repository,
      '--base',
      worktree === undefined ? fixture.base : fixture.head,
      ...(worktree === undefined ? ['--head', fixture.head, '--comparison', 'direct'] : ['--worktree', worktree]),
      ...(configuration === null ? [] : ['--config', configuration]),
      '--output',
      fixture.outputDirectory,
    ],
    options: { env: { ...fixture.environment, REDLINE_ENV: 'bun' }, extendEnv: false, reject: false, timeout: 6000 },
  };
}

it('runs the actual local command to validated artifacts with an unsandboxed warning', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('UNSANDBOXED');
    expect(result.stderr).not.toContain('Progress:');
    expect(result.stderr).not.toContain('- clean run.ts');
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(result.stdout).toContain('Reviewed  1 / 1   Omitted  0   Findings  0');
    expect(result.stdout).toContain('Verdict   Mergeable');
    expect(result.stdout).not.toContain('\u001b');
    expect(result.stdout).not.toContain('\r');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).version).toBe(4);
  } finally {
    await fixture.close();
  }
});

it.each([undefined, 'all'] as const)(
  'creates unique home-state output without --output for target %s',
  async (worktree) => {
    const fixture = await reviewFixture();
    try {
      const request = await command(fixture, undefined, worktree);
      const home = join(fixture.root, 'home-for-wrapped-report-paths-'.repeat(3));
      await mkdir(home);
      const options = { ...request.options, env: { ...request.options.env, HOME: home, USERPROFILE: home } };
      const parent = join(home, '.local/state/redline/reviews');
      for (let run = 0; run < 2; run++) {
        const result = await execa('bun', request.args.slice(0, -2), options);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('REDLINE  COMPLETED');
        const directories = await readdir(parent);
        expect(directories).toHaveLength(run + 1);
        for (const directory of directories) {
          expect(directory).toMatch(/^review-\d{8}T\d{9}Z-[\da-f-]{36}$/);
          const output = join(parent, directory);
          expect(result.stdout.replace(/\n[ \t]+/g, '')).toContain(parent);
          expect(JSON.parse(await readFile(join(output, 'reviews/review.json'), 'utf8')).version).toBe(4);
          expect(await readFile(join(output, 'reviews/review.md'), 'utf8')).toContain('# Redline review');
        }
      }
      await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fixture.close();
    }
  },
);

it('keeps explicit --output independent of the home directory', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, {
      ...request.options,
      cwd: fixture.root,
      env: { ...request.options.env, HOME: '', USERPROFILE: '' },
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.replace(/\n[ \t]+/g, '')).toContain(fixture.outputDirectory);
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).version).toBe(4);
    await expect(readdir(join(fixture.root, '.local'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

it.each([undefined, '', 'relative-home'])(
  'rejects default output with unavailable home %j before review work',
  async (home) => {
    const fixture = await reviewFixture();
    try {
      const request = await command(fixture);
      const result = await execa('bun', request.args.slice(0, -2), {
        ...request.options,
        cwd: fixture.root,
        env: { ...request.options.env, HOME: home, USERPROFILE: home },
      });
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain('argument-home-unavailable');
      expect(result.stderr).toContain('field: --output');
      expect(fixture.modelRequests).toEqual([]);
      expect(fixture.calls).toEqual([]);
      await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fixture.close();
    }
  },
);

it('does not prepare default output parents when configuration preflight fails', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const home = join(fixture.root, 'home');
    await mkdir(home);
    await writeFile(join(fixture.root, 'configuration.json'), '{}');
    const result = await execa('bun', request.args.slice(0, -2), {
      ...request.options,
      env: { ...request.options.env, HOME: home, USERPROFILE: home },
    });
    expect(result.exitCode).toBe(2);
    expect(fixture.modelRequests).toEqual([]);
    await expect(readdir(join(home, '.local'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

it('keeps the existing-parent requirement for explicit --output', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const parent = join(fixture.root, 'missing-parent');
    request.args[request.args.length - 1] = join(parent, 'review');
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    expect(fixture.modelRequests).toEqual([]);
    await expect(readdir(parent)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

it.each(['home', 'parent-link'] as const)(
  'rejects repository-owned default output through %s without creating parents',
  async (mode) => {
    const fixture = await reviewFixture();
    try {
      const request = await command(fixture);
      const home = mode === 'home' ? fixture.repository : join(fixture.root, 'home');
      if (mode === 'parent-link') {
        await mkdir(home);
        await symlink(fixture.repository, join(home, '.local'));
      }
      const result = await execa('bun', request.args.slice(0, -2), {
        ...request.options,
        env: { ...request.options.env, HOME: home, USERPROFILE: home },
      });
      expect(result.exitCode).toBe(1);
      expect(fixture.modelRequests).toEqual([]);
      expect(fixture.calls).toEqual([]);
      await expect(readdir(join(fixture.repository, '.local'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readdir(join(fixture.repository, 'state'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fixture.close();
    }
  },
);

it.each([{ roles: { warmup: 'review', review: 'review' } }, { bindings: [{ id: 'first' }, { id: 'second' }] }])(
  'rejects phase selection and multiple models before any review disclosure: %j',
  async (legacy) => {
    const fixture = await reviewFixture();
    try {
      const request = await command(fixture);
      await writeFile(
        join(fixture.root, 'configuration.json'),
        JSON.stringify({ ...fixture.configuration, ...legacy }),
      );
      const result = await execa('bun', request.args, request.options);
      expect(result.exitCode).toBe(2);
      expect(fixture.modelRequests).toEqual([]);
      expect(fixture.calls).toEqual([]);
      expect(fixture.authorizations).toEqual([]);
      expect(fixture.toolAuthorizations).toEqual([]);
      await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fixture.close();
    }
  },
);

it.each([
  ['openai-chat-completions', 'max_completion_tokens', 20],
  ['openai-responses', 'max_output_tokens', 18],
] as const)(
  'uses the default output cap for warmup and file review without external tools on %s',
  (protocol, tokenField, reported) =>
    Effect.gen(function* () {
      const fixture = yield* Effect.acquireRelease(
        Effect.promise(() => reviewFixture()),
        (resource) => Effect.promise(() => resource.close()),
      );
      fixture.configuration.model.protocol = protocol;
      const request = yield* Effect.promise(() => command(fixture));
      yield* Effect.promise(() =>
        writeFile(
          join(fixture.root, 'configuration.json'),
          JSON.stringify({
            model: { ...fixture.configuration.model, controls: {} },
          }),
        ),
      );
      const result = yield* Effect.promise(() => execa('bun', request.args, request.options));
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain('UNSANDBOXED');
      expect(result.stdout).toContain('REDLINE  COMPLETED');
      const report = JSON.parse(
        yield* Effect.promise(() => readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.status).toBe('completed');
      expect(report.records[0].outcome).toBe('clean');
      expect(fixture.modelRequests).toHaveLength(2);
      expect(fixture.modelRequests.every((body) => body[tokenField] === 100000)).toBe(true);
      expect(result.stdout).toContain('Model calls: 2.');
      expect(result.stdout).toContain(`Output tokens: ${reported} reported`);
      expect(result.stdout).not.toContain('undefined');
      expect(fixture.calls).toEqual([]);
      expect(fixture.toolAuthorizations).toEqual([]);
    }).pipe(Effect.scoped, Effect.runPromise),
);

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'forwards owner-selected token caps above old software ceilings unchanged through %s',
  async (protocol) => {
    const fixture = await reviewFixture();
    fixture.configuration.model.protocol = protocol;
    Object.assign(fixture.configuration.model.controls, {
      maxOutputTokens: 409600,
      reasoning: { effort: 'high' },
    });
    fixture.configuration.run.maxOutputTokens = 100000001;
    try {
      const request = await command(fixture);
      const result = await execa('bun', request.args, request.options);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('REDLINE  COMPLETED');
      expect(fixture.modelRequests).toHaveLength(3);
      for (const body of fixture.modelRequests) {
        expect(body[protocol === 'openai-responses' ? 'max_output_tokens' : 'max_completion_tokens']).toBe(409600);
        expect(body).toMatchObject(
          protocol === 'openai-responses' ? { reasoning: { effort: 'high' } } : { reasoning_effort: 'high' },
        );
      }
    } finally {
      await fixture.close();
    }
  },
);

it('reports provider rejection of a large selected cap without clamping, failover or raw error text', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewFailure: { status: 400, message: 'synthetic-selected-token PRIVATE_PROVIDER_LIMIT' },
  });
  Object.assign(fixture.configuration.model.controls, {
    maxOutputTokens: 409600,
    reasoning: { effort: 'high' },
  });
  fixture.configuration.run.maxOutputTokens = 100000001;
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    expect(fixture.modelRequests).toHaveLength(2);
    expect(
      fixture.modelRequests.every((body) => body.max_completion_tokens === 409600 && body.reasoning_effort === 'high'),
    ).toBe(true);
    const bytes = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const report = JSON.parse(bytes);
    expect(report.records[0].attempts).toMatchObject([
      { failure: { code: 'model-provider', httpStatus: 400, retryable: false } },
    ]);
    expect(bytes + result.stdout + result.stderr).not.toContain('PRIVATE_PROVIDER_LIMIT');
    expect(bytes + result.stdout + result.stderr).not.toContain('synthetic-selected-token');
  } finally {
    await fixture.close();
  }
});

it.each([false, true])('renders compact reports with --verbose=%s without changing review calls', async (verbose) => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const result = await execa('bun', [...request.args, ...(verbose ? ['--verbose'] : [])], request.options);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(result.stdout).toContain('Reports');
    expect(result.stdout).toContain('reviews/review.md');
    expect(result.stdout).toContain('reviews/review.json');
    expect(result.stdout.includes('Synthetic fixture does not attest semantic analysis.')).toBe(verbose);
    expect(result.stdout.includes('Selected index query observed: false')).toBe(verbose);
    expect(fixture.modelRequests).toHaveLength(3);
    expect(JSON.stringify(fixture.modelRequests)).not.toContain('--verbose');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).status).toBe(
      'completed',
    );
  } finally {
    await fixture.close();
  }
});

it('streams plain --progress events on stderr without changing the report or review calls', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const result = await execa('bun', [...request.args, '--progress'], request.options);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(result.stdout).toContain('Reviewed  1 / 1   Omitted  0   Findings  0');
    expect(fixture.modelRequests).toHaveLength(3);
    expect(JSON.stringify(fixture.modelRequests)).not.toContain('--progress');
    expect(result.stderr).toContain('Progress: Capturing Git changes.');
    expect(result.stderr).toContain('Progress: Checking configured tools and warmup.');
    expect(result.stderr).toContain('Progress: Reviewing files.');
    expect(result.stderr).not.toContain('- clean run.ts');
    expect(result.stderr).not.toContain('• clean run.ts');
    expect(result.stderr).toContain('Progress: Writing validated artifacts.');
    expect(result.stderr).toContain('Progress: Review completed.');
    expect(result.stderr.indexOf('UNSANDBOXED')).toBeLessThan(result.stderr.indexOf('Progress:'));
    expect(result.stderr).not.toContain('\u001b');
    expect(result.stderr).not.toContain('\r');
    expect(result.stdout).not.toContain('Progress:');
  } finally {
    await fixture.close();
  }
});

it.each([
  [undefined, true, false],
  ['dumb', true, false],
  [undefined, false, false],
  [undefined, true, true],
] as const)(
  'selects interactive CLI rendering with TERM=%s, progress=%s and NO_COLOR=%s',
  async (term, progress, noColor) => {
    const stdout: string[] = [],
      stderr: string[] = [];
    let duringReview = '';
    const fixture = await reviewFixture(undefined, {
      onReview: async () => {
        vi.advanceTimersByTime(160);
        duringReview = stderr.join('');
      },
    });
    const request = await command(fixture);
    const descriptors = (['isTTY', 'columns', 'cursorTo', 'moveCursor', 'clearLine'] as const).map(
      (key) => [key, Object.getOwnPropertyDescriptor(process.stderr, key)] as const,
    );
    try {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      Object.defineProperties(process.stderr, {
        isTTY: { configurable: true, value: true },
        columns: { configurable: true, value: 80 },
        cursorTo: { configurable: true, value: (column: number) => cursorTo(process.stderr, column) },
        moveCursor: { configurable: true, value: (x: number, y: number) => moveCursor(process.stderr, x, y) },
        clearLine: { configurable: true, value: (direction: -1 | 0 | 1) => clearLine(process.stderr, direction) },
      });
      vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        stdout.push(String(chunk));
        return true;
      });
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        stderr.push(String(chunk));
        return true;
      });
      const result = await main([...request.args.slice(1), ...(progress ? ['--progress'] : [])], {
        ...fixture.environment,
        ...(term === undefined ? {} : { TERM: term }),
        ...(noColor ? { NO_COLOR: '' } : {}),
      });
      expect(result).toBe(0);
      expect(duringReview.includes('Reviewing run.ts')).toBe(progress && term !== 'dumb');
      expect(duringReview.includes('Progress: Reviewing files.')).toBe(progress && term === 'dumb');
      expect(duringReview).not.toContain('Review completed.');
      expect(stdout.join('')).toContain('REDLINE  COMPLETED');
      expect(stdout.join('')).not.toContain('Progress:');
      expect(stderr.join('')).not.toContain('- clean run.ts');
      expect(stderr.join('')).not.toContain('• clean run.ts');
      expect(stderr.join('').includes('1/1 processed')).toBe(progress && term !== 'dumb');
      const escapes = stderr.join('').split('\u001b').slice(1);
      expect(escapes.some((part) => /^\[[\d;]*[AGK]/u.test(part))).toBe(progress && term !== 'dumb');
      expect(escapes.some((part) => /^\[[\d;]*m/u.test(part))).toBe(term !== 'dumb' && !noColor);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
      for (const [key, descriptor] of descriptors) {
        if (descriptor === undefined) Reflect.deleteProperty(process.stderr, key);
        else Object.defineProperty(process.stderr, key, descriptor);
      }
      await fixture.close();
    }
  },
);

it('uses an explicitly selected native JSON-object mode for warmup and every review turn', async () => {
  const fixture = await reviewFixture(undefined, { fenceWithoutJsonObject: true });
  try {
    const request = await command(fixture);
    await writeFile(
      join(fixture.root, 'configuration.json'),
      JSON.stringify({
        ...fixture.configuration,
        outputMode: 'json-object',
        model: {
          ...fixture.configuration.model,
          capabilities: { ...fixture.configuration.model.capabilities, jsonObject: true },
        },
      }),
    );
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8')).gate).toBe('ready');
    expect(fixture.modelRequests.length).toBeGreaterThan(1);
    expect(
      fixture.modelRequests.every((request) => {
        const format = request.response_format;
        return format !== null && typeof format === 'object' && 'type' in format && format.type === 'json_object';
      }),
    ).toBe(true);
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))).toMatchObject({
      status: 'completed',
      coverage: { reviewedFiles: 1, omittedFiles: 0 },
    });
  } finally {
    await fixture.close();
  }
});

it('rejects native JSON-object selection without declared support before model calls', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    await writeFile(
      join(fixture.root, 'configuration.json'),
      JSON.stringify({ ...fixture.configuration, outputMode: 'json-object' }),
    );
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(fixture.modelRequests).toEqual([]);
    await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

it.each([20, 100])('runs the 25-file native JSON-object batch within a %s-call ceiling', async (maxModelCalls) => {
  const fixture = await reviewFixture(undefined, { fenceWithoutJsonObject: true });
  try {
    for (let index = 1; index <= 24; index++)
      await writeFile(join(fixture.repository, `extra-${index}.ts`), `export const value = ${index};\n`);
    fixture.git('add', '.');
    fixture.git('commit', '--quiet', '-m', 'batch files');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    const request = await command(fixture);
    await writeFile(
      join(fixture.root, 'configuration.json'),
      JSON.stringify({
        ...fixture.configuration,
        outputMode: 'json-object',
        model: {
          ...fixture.configuration.model,
          capabilities: { ...fixture.configuration.model.capabilities, jsonObject: true },
        },
        run: {
          ...fixture.configuration.run,
          maxModelCalls,
          maxOutputTokens: 100000,
          timeout: 600000,
          maxRequest: 16777216,
          maxResponse: 16777216,
          maxConversation: 2097152,
        },
      }),
    );
    const result = await execa('bun', request.args, { ...request.options, timeout: 20000 });
    const report = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    const complete = maxModelCalls === 100;
    expect(result.exitCode).toBe(complete ? 0 : 1);
    expect(report.coverage.complete).toBe(complete);
    expect(report.coverage.reviewedFiles === 25).toBe(complete);
    expect(report.records).toHaveLength(25);
    expect(report.usage.modelCalls).toBeLessThanOrEqual(maxModelCalls);
    expect(report.usage.modelCalls > 20).toBe(complete);
    expect(fixture.modelRequests).toHaveLength(report.usage.modelCalls);
  } finally {
    await fixture.close();
  }
});

it('preserves OpenRouter reasoning through warmup, review and native tool continuation', async () => {
  const metadata = {
    reasoning: 'Synthetic reasoning metadata, not source evidence.',
    reasoning_details: [
      { type: 'reasoning.text', text: 'Synthetic text.', signature: 'synthetic-signature', index: 0 },
      { type: 'reasoning.summary', summary: 'Synthetic summary.', id: 'summary-id', format: 'unknown', index: 1 },
      { type: 'reasoning.encrypted', data: 'opaque-synthetic-data', id: 'encrypted-id', index: 2 },
    ],
  };
  const fixture = await reviewFixture(undefined, { chatFields: metadata });
  try {
    fixture.configuration.model.provider = 'openrouter';
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'))).toMatchObject({
      gate: 'ready',
      model: { status: 'valid', failure: null },
    });
    const continuation = fixture.modelRequests.find(
      (request) => Array.isArray(request.messages) && request.messages.some((message) => message.role === 'tool'),
    );
    expect(continuation?.messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: 'assistant', ...metadata })]),
    );
    const artifacts = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    expect(JSON.parse(artifacts).status).toBe('completed');
    expect(artifacts).not.toContain('opaque-synthetic-data');
    expect(artifacts).not.toContain('Synthetic reasoning metadata');
  } finally {
    await fixture.close();
  }
});

it.each([
  [{ reasoning: { unsupported: true } }, 'invalid-response'],
  [{ reasoning_details: [{ type: 'reasoning.unknown', text: 'unsupported' }] }, 'invalid-response'],
  [{ content: '{}' }, 'output-schema'],
  [{ content: 'not JSON' }, 'output-schema'],
] as const)('reports a safe precise warmup failure for %j', async (chatFields, failure) => {
  const fixture = await reviewFixture(undefined, { chatFields });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    const summary = result.stdout.replace(/\s+/gu, ' ');
    expect(summary).toContain(
      failure === 'output-schema'
        ? 'The model startup response did not match the required format.'
        : 'The model returned an invalid startup response.',
    );
    expect(summary).toContain('No file reviews started.');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'))).toMatchObject({
      gate: 'blocked',
      model: { status: 'invalid', failure, claims: null },
      requiredCapabilityFailure: false,
    });
    const report = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(report).toMatchObject({ status: 'failed', coverage: { reviewedFiles: 0 } });
    expect(fixture.modelRequests).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});

it('reports a guarded warmup request failure without persisting selected credentials', async () => {
  const secret = 'synthetic-selected-token';
  const fixture = await reviewFixture(undefined, { chatFields: { reasoning: secret } });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.replace(/\s+/gu, ' ')).toContain('The credential guard rejected unsafe startup data.');
    const warmup = await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8');
    expect(JSON.parse(warmup)).toMatchObject({
      gate: 'blocked',
      model: { status: 'failed', failure: 'credential-exposure', claims: null },
    });
    const review = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    expect(result.stdout + result.stderr + warmup + review).not.toContain(secret);
    expect(fixture.modelRequests).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});

it('accepts a user-selected 3000000 ms model timeout through the actual Bun CLI', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.model.controls.limits, { timeout: 3000000 });
  fixture.configuration.run.timeout = 6000000;
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(report.records[0].attempts[0].timeoutMs).toBe(3000000);
    expect(report.status).toBe('completed');
  } finally {
    await fixture.close();
  }
});

it('explains an out-of-range binding token limit before disclosure or model calls', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.model.controls, { maxOutputTokens: Number.MAX_SAFE_INTEGER + 1 });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-value-out-of-range');
    expect(result.stderr).toContain('field: model.controls.maxOutputTokens');
    expect(result.stderr).toContain('allowed: 1..9007199254740991');
    expect(result.stderr).toContain('configured: 9007199254740992');
    expect(result.stderr).not.toContain('UNSANDBOXED');
    expect(result.stdout).toBe('');
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.calls).toEqual([]);
    expect(await readdir(fixture.root)).not.toContain('review');
  } finally {
    await fixture.close();
  }
});

it.each([
  {
    group: 'run',
    key: 'maxOutputTokens',
    value: Number.MAX_SAFE_INTEGER + 1,
    allowed: '1..9007199254740991',
    field: 'run.maxOutputTokens',
  },
  {
    group: 'limits',
    key: 'timeout',
    value: 0.5,
    allowed: '1..9007199254740991',
    field: 'model.controls.limits.timeout',
  },
  { group: 'review', key: 'concurrency', value: 0, allowed: '1..9007199254740991', field: 'review.concurrency' },
])('reports the exact numeric configuration field $field', async ({ group, key, value, allowed, field }) => {
  const fixture = await reviewFixture();
  Object.assign(
    group === 'run'
      ? fixture.configuration.run
      : group === 'review'
        ? fixture.configuration.review
        : fixture.configuration.model.controls.limits,
    { [key]: value },
  );
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-value-out-of-range');
    expect(result.stderr).toContain('field: ' + field);
    expect(result.stderr).toContain('allowed: ' + allowed);
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.calls).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it('rejects selected request caps exceeding the owner run budget before any model or tool work', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.model.controls, { maxOutputTokens: 409600 });
  fixture.configuration.run.maxOutputTokens = 409599;
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-token-budget-conflict');
    expect(result.stderr).toContain('model.controls.maxOutputTokens');
    expect(result.stderr).toContain('run.maxOutputTokens');
    expect(result.stderr).toContain('allowed: 1..409599');
    expect(result.stderr).not.toContain('UNSANDBOXED');
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.calls).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it('never echoes a credential supplied as an invalid numeric setting', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.model.controls, {
    maxOutputTokens: fixture.environment.SELECTED_MODEL_KEY,
  });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('model.controls.maxOutputTokens');
    expect(result.stderr).not.toContain('synthetic-selected-token');
    expect(result.stderr).not.toContain('configured:');
    expect(fixture.modelRequests).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it.each(['malformed-json', 'unknown-control', 'missing-credential'] as const)(
  'reports safe preflight diagnostics for %s without echoing input or credentials',
  async (failure) => {
    const fixture = await reviewFixture();
    if (failure === 'unknown-control')
      Object.assign(fixture.configuration.model.controls, { 'synthetic-selected-token': true });
    try {
      const request = await command(fixture);
      if (failure === 'malformed-json')
        await writeFile(join(fixture.root, 'configuration.json'), '{"synthetic-selected-token":');
      const env = { ...request.options.env };
      if (failure === 'missing-credential') delete (env as Partial<typeof env>).SELECTED_MODEL_KEY;
      const result = await execa('bun', request.args, { ...request.options, env });
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain(
        failure === 'malformed-json'
          ? 'config-json-invalid'
          : failure === 'missing-credential'
            ? 'config-credential-unavailable'
            : 'config-invalid-value',
      );
      expect(result.stderr).toContain(
        'field: ' +
          (failure === 'malformed-json'
            ? 'configuration'
            : failure === 'missing-credential'
              ? 'model.credential.reference'
              : 'model.controls'),
      );
      expect(result.stderr).not.toContain('synthetic-selected-token');
      expect(result.stderr).not.toContain('SELECTED_MODEL_KEY');
      expect(result.stderr).not.toContain('UNSANDBOXED');
      expect(fixture.modelRequests).toEqual([]);
      expect(fixture.calls).toEqual([]);
    } finally {
      await fixture.close();
    }
  },
);

it.each(['--repository', '--output'] as const)(
  'names the invalid absolute-path argument %s without echoing its value',
  async (flag) => {
    const fixture = await reviewFixture();
    try {
      const request = await command(fixture);
      request.args[request.args.indexOf(flag) + 1] = 'synthetic-selected-token';
      const result = await execa('bun', request.args, request.options);
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain('argument-absolute-path-required');
      expect(result.stderr).toContain('stage: arguments');
      expect(result.stderr).toContain('field: ' + flag);
      expect(result.stderr).not.toContain('synthetic-selected-token');
      expect(fixture.modelRequests).toEqual([]);
    } finally {
      await fixture.close();
    }
  },
);

it('explains conflicting committed and worktree target arguments before configuration loading', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    const result = await execa('bun', [...request.args, '--worktree', 'all'], request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('argument-conflict');
    expect(result.stderr).toContain('field: --worktree');
    expect(fixture.modelRequests).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it('uses the private redline.json default when --config is omitted', async () => {
  const fixture = await reviewFixture();
  try {
    const directory = join(fixture.root, '.config/redline');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'redline.json'), JSON.stringify(fixture.configuration));
    const request = await command(fixture, null);
    const result = await execa('bun', request.args, {
      ...request.options,
      env: { ...request.options.env, HOME: fixture.root, USERPROFILE: fixture.root },
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('REDLINE  COMPLETED');
    expect(fixture.modelRequests.length).toBeGreaterThan(0);
  } finally {
    await fixture.close();
  }
});

it('explains a missing default without searching the repository or creating configuration', async () => {
  const fixture = await reviewFixture();
  try {
    await writeFile(join(fixture.repository, 'redline.json'), JSON.stringify(fixture.configuration));
    const request = await command(fixture, null);
    const result = await execa('bun', request.args, {
      ...request.options,
      env: { ...request.options.env, HOME: fixture.root, USERPROFILE: fixture.root },
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('configuration file not found');
    expect(result.stderr).toContain('~/.config/redline/redline.json');
    expect(result.stdout).toBe('');
    expect(fixture.modelRequests).toEqual([]);
    await expect(readFile(join(fixture.root, '.config/redline/redline.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await fixture.close();
  }
});

it('emits a complete provenance manifest and an independently retainable digest through the CLI', async () => {
  const fixture = await reviewFixture(undefined, { baseFiles: { 'asset.bin': Buffer.from([0, 255]) } });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(0);
    const bytes = await readFile(join(fixture.outputDirectory, 'reviews/provenance.json'));
    const manifest = JSON.parse(bytes.toString()) as {
      version: number;
      entries: { path: string; bytes: number; sha256: string }[];
    };
    expect(manifest.version).toBe(1);
    const expected = (await readdir(fixture.outputDirectory, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => relative(fixture.outputDirectory, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter(
        (path) =>
          path === 'capture.json' ||
          path === 'reviews/review.json' ||
          path.startsWith('bundle/') ||
          path.startsWith('source/'),
      )
      .sort();
    expect(manifest.entries.map((entry) => entry.path)).toEqual(expected);
    expect(manifest.entries.find((entry) => entry.path === 'source/run.ts')).toEqual({
      path: 'source/run.ts',
      bytes: 31,
      sha256: '09af06f0d0e6835d8771fa7adc3d8c10e9be393e825ae56387510795148701a1',
    });
    expect(manifest.entries.find((entry) => entry.path === 'source/asset.bin')?.bytes).toBe(2);
    for (const entry of manifest.entries) {
      const content = await readFile(join(fixture.outputDirectory, entry.path));
      expect(entry.bytes).toBe(content.length);
      expect(entry.sha256).toBe(createHash('sha256').update(content).digest('hex'));
    }
    expect(result.stdout).toContain('Provenance SHA-256: ' + createHash('sha256').update(bytes).digest('hex'));
    expect(bytes.toString()).not.toContain(fixture.environment.SELECTED_MODEL_KEY);
    expect(bytes.toString()).not.toContain(fixture.environment.TOOL_KEY);
  } finally {
    await fixture.close();
  }
});

it('rejects linked provenance input without deleting completed review artifacts', async () => {
  const fixture = await reviewFixture(undefined, {
    onReview: async (root) => {
      await writeFile(join(root, 'outside.txt'), 'must not enter the manifest');
      await symlink(join(root, 'outside.txt'), join(root, 'review/bundle/untrusted-link'));
    },
  });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).not.toContain('Provenance SHA-256:');
    expect(result.stderr).toContain('retained artifacts are not erased');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).status).toBe(
      'completed',
    );
    await expect(readFile(join(fixture.outputDirectory, 'reviews/provenance.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readFile(join(fixture.root, 'outside.txt'), 'utf8')).toBe('must not enter the manifest');
  } finally {
    await fixture.close();
  }
});

it.each(['staged', 'unstaged', 'all'] as const)(
  'reviews the actual %s working-tree command without changing its index',
  async (mode) => {
    const fixture = await reviewFixture();
    try {
      await writeFile(join(fixture.repository, 'run.ts'), 'one\ntwo\nreturn retry(request, signal);\n');
      if (mode !== 'unstaged') fixture.git('add', 'run.ts');
      const before = fixture.git('status', '--porcelain');
      const request = await command(fixture, join(fixture.root, 'configuration.json'), mode);
      expect((await execa('bun', request.args, request.options)).exitCode).toBe(0);
      expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toContain(
        'return retry(request, signal);',
      );
      expect(fixture.git('status', '--porcelain')).toBe(before);
    } finally {
      await fixture.close();
    }
  },
);

it('returns exit 2 before disclosure for repository-owned configuration', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture, join(fixture.repository, 'configuration.json'));
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('config-location-denied');
    expect(result.stderr).toContain('field: configuration.path');
    expect(result.stderr).not.toContain(fixture.repository);
    expect(result.stdout).toBe('');
    expect(fixture.modelRequests).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it.each([false, true])(
  'returns exit 1 with incomplete artifacts for invalid evidence with progress=%s',
  async (progress) => {
    const fixture = await reviewFixture({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding({ evidence: 'invented' })],
    });
    try {
      const request = await command(fixture);
      const result = await execa('bun', [...request.args, ...(progress ? ['--progress'] : [])], request.options);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toContain('REDLINE  INCOMPLETE');
      expect(result.stderr.includes('Progress: Review incomplete.')).toBe(progress);
      expect(result.stderr).not.toContain('- omitted run.ts');
      expect(result.stdout).toContain('Finding evidence differs from the diff');
      expect(result.stdout).not.toContain('Omitted files');
      expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))).toMatchObject({
        coverage: { complete: false },
        verdict: { status: 'inconclusive' },
        findings: [],
      });
    } finally {
      await fixture.close();
    }
  },
);

it('finishes progress with exit 1 when capture fails before any model calls', async () => {
  const fixture = await reviewFixture();
  try {
    const request = await command(fixture);
    await mkdir(fixture.outputDirectory);
    const result = await execa('bun', [...request.args, '--progress'], request.options);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Progress: Capturing Git changes.');
    expect(result.stderr).toContain('Progress: Review failed.');
    expect(result.stderr).toContain('redline: review failed; retained artifacts are not erased');
    expect(result.stderr).not.toContain('Progress: Review completed.');
    expect(fixture.modelRequests).toEqual([]);
    expect(result.stdout).toBe('');
  } finally {
    await fixture.close();
  }
});

it('releases signal handlers before returning a failed review to the calling Effect', async () => {
  const fixture = await reviewFixture();
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    const request = await command(fixture);
    await mkdir(fixture.outputDirectory);
    const before = [process.listeners('SIGINT'), process.listeners('SIGTERM')];
    const result = await Effect.runPromise(
      cli(request.args.slice(1), fixture.environment).pipe(
        Effect.map((code) => ({ code, listeners: [process.listeners('SIGINT'), process.listeners('SIGTERM')] })),
      ),
    );
    expect(result).toEqual({ code: 1, listeners: before });
  } finally {
    stderr.mockRestore();
    await fixture.close();
  }
});

it('keeps the other signal handled while cancelling a review', async () => {
  const before = { interrupt: process.rawListeners('SIGINT'), terminate: process.rawListeners('SIGTERM') };
  let protectedDuringCleanup = false;
  const fixture = await reviewFixture(undefined, {
    onReviewRequest: () => {
      // Invoke only this CLI's listener, not the test runner's process handlers.
      const interrupt = process.rawListeners('SIGINT').find((handler) => !before.interrupt.includes(handler));
      interrupt?.call(process, 'SIGINT');
      protectedDuringCleanup = process.rawListeners('SIGTERM').some((handler) => !before.terminate.includes(handler));
    },
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    const request = await command(fixture);
    expect(await main(request.args.slice(1), fixture.environment)).toBe(130);
    expect(protectedDuringCleanup).toBe(true);
    expect(process.rawListeners('SIGINT')).toEqual(before.interrupt);
    expect(process.rawListeners('SIGTERM')).toEqual(before.terminate);
  } finally {
    stderr.mockRestore();
    await fixture.close();
  }
});

it('interrupts active CLI review work and releases progress and signal handlers when the caller aborts', async () => {
  const controller = new AbortController();
  const fixture = await reviewFixture(undefined, { delayReviewMs: 2000, onReviewRequest: () => controller.abort() });
  const before = [process.listeners('SIGINT'), process.listeners('SIGTERM')];
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    const request = await command(fixture);
    const exit = await Effect.runPromiseExit(cli([...request.args.slice(1), '--progress'], fixture.environment), {
      signal: controller.signal,
    });
    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect([process.listeners('SIGINT'), process.listeners('SIGTERM')]).toEqual(before);
    expect(stderr).toHaveBeenLastCalledWith(expect.stringContaining('Progress: Review cancelled.'));
    expect(stdout).not.toHaveBeenCalled();
  } finally {
    stderr.mockRestore();
    stdout.mockRestore();
    await fixture.close();
  }
});

it.each([
  { signal: 'SIGINT', progress: false },
  { signal: 'SIGINT', progress: true },
  { signal: 'SIGTERM', progress: true },
] as const)(
  'returns exit 130 and cancels owned SDK work on $signal with progress=$progress',
  async ({ signal, progress }) => {
    const requested = Effect.runSync(Deferred.make<void>());
    const release = Effect.runSync(Deferred.make<void>());
    const fixture = await reviewFixture(undefined, {
      onReviewRequest: () => Effect.runSync(Deferred.succeed(requested, undefined)),
      onReview: () => Effect.runPromise(Deferred.await(release)),
    });
    const request = await command(fixture);
    const child = execa('bun', [...request.args, ...(progress ? ['--progress'] : [])], request.options);
    try {
      await Promise.race([
        Effect.runPromise(Deferred.await(requested)),
        child.then(() => {
          throw new Error('Review exited before the model request');
        }),
      ]);
      expect(fixture.modelRequests.length).toBeGreaterThanOrEqual(2);
      child.kill(signal);
      const result = await child;
      expect(result.stderr.includes('Progress: Reviewing files.')).toBe(progress);
      expect(result.exitCode).toBe(130);
      expect(result.stderr).toContain('cancelled');
      expect(result.stderr.includes('Progress: Review cancelled.')).toBe(progress);
      expect(result.stderr).not.toContain('\u001b');
      expect(result.stderr).not.toContain('\r');
      expect(fixture.git('status', '--porcelain')).toBe('');
    } finally {
      Effect.runSync(Deferred.succeed(release, undefined));
      child.kill('SIGTERM');
      await child;
      await fixture.close();
    }
  },
);
