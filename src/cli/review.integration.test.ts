import { createHash } from 'node:crypto';
import { writeFile, readFile, readdir, symlink, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { clearLine, cursorTo, moveCursor } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it, vi } from 'vitest';
import { reviewFixture } from '../application/review.fixture.ts';
import { finding } from '../review/report.fixture.ts';
import { main } from './main.ts';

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
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).version).toBe(3);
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
        bindings: fixture.configuration.bindings.map((binding) => ({
          ...binding,
          capabilities: { ...binding.capabilities, jsonObject: true },
        })),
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
        bindings: fixture.configuration.bindings.map((binding) => ({
          ...binding,
          capabilities: { ...binding.capabilities, jsonObject: true },
        })),
        run: {
          ...fixture.configuration.run,
          maxModelCalls,
          maxToolCalls: 50,
          maxOutputTokens: 100000,
          timeoutMs: 600000,
          maxRequestBytes: 16777216,
          maxResponseBytes: 16777216,
          maxConversationBytes: 2097152,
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
    fixture.configuration.bindings[0]!.provider = 'openrouter';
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
    expect(result.stdout).toContain('Warmup model response rejected: ' + failure);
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
    expect(result.stdout).toContain('Warmup model request failed: credential-exposure');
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

it.each([false, true])('returns exit 130 and cancels owned SDK work on SIGINT with progress=%s', async (progress) => {
  const fixture = await reviewFixture(undefined, { delayReviewMs: 2000 });
  const request = await command(fixture);
  const child = execa('bun', [...request.args, ...(progress ? ['--progress'] : [])], request.options);
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });
  try {
    for (
      let i = 0;
      i < 100 && (fixture.modelRequests.length < 2 || (progress && !stderr.includes('Progress: Reviewing files.')));
      i++
    )
      await delay(20);
    expect(fixture.modelRequests.length).toBeGreaterThanOrEqual(2);
    expect(stderr.includes('Progress: Reviewing files.')).toBe(progress);
    child.kill('SIGINT');
    const result = await child;
    expect(result.exitCode).toBe(130);
    expect(result.stderr).toContain('cancelled');
    expect(result.stderr.includes('Progress: Review cancelled.')).toBe(progress);
    expect(result.stderr).not.toContain('\u001b');
    expect(result.stderr).not.toContain('\r');
    expect(fixture.git('status', '--porcelain')).toBe('');
  } finally {
    child.kill('SIGTERM');
    await child;
    await fixture.close();
  }
});
