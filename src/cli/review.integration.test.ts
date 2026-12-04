import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';
import { reviewFixture } from '../application/review.fixture.ts';
import { finding } from '../review/report.fixture.ts';

async function command(
  fixture: Awaited<ReturnType<typeof reviewFixture>>,
  configuration = join(fixture.root, 'configuration.json'),
  worktree?: 'staged' | 'unstaged' | 'all',
) {
  await writeFile(configuration, JSON.stringify(fixture.configuration));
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
      '--config',
      configuration,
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
    expect(result.stdout).toContain('Review completed.');
    expect(result.stdout).toContain('Coverage: 1/1 required files reviewed; 0 omitted; 0 excluded.');
    expect(result.stdout).toContain('Findings: 0');
    expect(result.stdout).not.toContain('\u001b');
    expect(result.stdout).not.toContain('\r');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).version).toBe(3);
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

it('returns exit 1 with incomplete artifacts rather than a clean result for invalid evidence', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ evidence: 'invented' })],
  });
  try {
    const request = await command(fixture);
    const result = await execa('bun', request.args, request.options);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('incomplete');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))).toMatchObject({
      coverage: { complete: false },
      verdict: { status: 'inconclusive' },
      findings: [],
    });
  } finally {
    await fixture.close();
  }
});

it('returns exit 130 and cancels owned SDK work on SIGINT', async () => {
  const fixture = await reviewFixture(undefined, { delayReviewMs: 2000 });
  const request = await command(fixture);
  const child = execa('bun', request.args, request.options);
  try {
    for (let i = 0; i < 100 && fixture.modelRequests.length < 2; i++) await delay(20);
    expect(fixture.modelRequests.length).toBeGreaterThanOrEqual(2);
    child.kill('SIGINT');
    const result = await child;
    expect(result.exitCode).toBe(130);
    expect(result.stderr).toContain('cancelled');
    expect(fixture.git('status', '--porcelain')).toBe('');
  } finally {
    child.kill('SIGTERM');
    await child;
    await fixture.close();
  }
});
