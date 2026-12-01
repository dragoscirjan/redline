import { writeFile, readFile, symlink, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
import { afterEach, expect, it } from 'vitest';
import { warmupFixture } from '../application/warmup.fixture.ts';
import { readWarmupReport, writeWarmupReport } from './warmup-artifact.ts';
import { parseWarmupReport } from './warmup-report.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('rejects a ready indexing report without its observed index or reuse action', async () => {
  const fixture = await warmupFixture({ calls: ['index_probe', 'index_prepare', 'index_query'] });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(() => parseWarmupReport({ ...report, indexing: { ...report.indexing, action: null } })).toThrow();
});

it.each([
  { stage: 'indexOrReuse', status: 'invalid' },
  { stage: 'indexOrReuse', status: 'failed' },
  { stage: 'indexOrReuse', status: 'tool-error' },
  { stage: 'query', status: 'invalid' },
  { stage: 'query', status: 'failed' },
  { stage: 'query', status: 'tool-error' },
] as const)('rejects $stage=$status when its prerequisite never succeeded', async ({ stage, status }) => {
  const fixture = await warmupFixture({ required: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  const indexing = { ...report.indexing, [stage]: { ...report.indexing[stage], status } };
  expect(() => parseWarmupReport({ ...report, indexing })).toThrow('Inconsistent warmup report');
});

it('accepts an invalid query after successful preparation and leaves later stages uncalled after failure', async () => {
  const fixture = await warmupFixture({
    required: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
    results: { query: { matches: ['not-captured.ts'] } },
  });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(parseWarmupReport(report).indexing).toMatchObject({
    probe: { status: 'success' },
    indexOrReuse: { status: 'success' },
    query: { status: 'invalid' },
  });
});

it('reads validated diagnostics only for their expected capture identity', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(await readWarmupReport(fixture.capture)).toEqual(report);
  await expect(
    readWarmupReport({ ...fixture.capture, contextSnapshot: { ...fixture.identity, head: 'different' } }),
  ).rejects.toThrow('identity mismatch');
  expect(() => parseWarmupReport({ ...report, gate: 'blocked' })).toThrow('Inconsistent');
});

it('preserves an existing diagnostic artifact rather than overwriting it', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  const path = join(fixture.reviewDirectory, 'warmup.json');
  await writeFile(path, 'existing artifact');
  await expect(Effect.runPromise(fixture.run())).rejects.toThrow('persistence failed');
  expect(await readFile(path, 'utf8')).toBe('existing artifact');
});

it('refuses symlinked and oversized diagnostic artifacts', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  await Effect.runPromise(fixture.run());
  const path = join(fixture.reviewDirectory, 'warmup.json');
  const target = join(fixture.root, 'warmup.json');
  await rename(path, target);
  await symlink(target, path);
  await expect(readWarmupReport(fixture.capture)).rejects.toThrow();
  await writeFile(target, 'x'.repeat(131073));
  await expect(readWarmupReport({ ...fixture.capture, reviewDirectory: fixture.root })).rejects.toThrow('size');
});

it.each(['source', 'repository'])('rejects a two-dot-prefixed descendant inside protected %s', async (scope) => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  const protectedDirectory = scope === 'source' ? fixture.sourceDirectory : join(fixture.root, 'repository');
  const destination = join(protectedDirectory, '..reviews');
  await mkdir(destination, { recursive: true });
  const capture = {
    ...fixture.capture,
    reviewDirectory: destination,
    ...(scope === 'repository' ? { repositoryDirectory: protectedDirectory } : {}),
  };
  await expect(writeWarmupReport(capture, report, new AbortController().signal)).rejects.toThrow(
    'Unsafe warmup artifact directory',
  );
  await expect(readFile(join(destination, 'warmup.json'))).rejects.toThrow('ENOENT');
});

it('permits a true sibling with a two-dot-prefixed name outside captured source', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  const reviewDirectory = join(fixture.root, '..reviews');
  await mkdir(reviewDirectory);
  const capture = { ...fixture.capture, reviewDirectory };
  await writeWarmupReport(capture, report, new AbortController().signal);
  expect(await readWarmupReport(capture)).toEqual(report);
});

it('never writes diagnostics inside the captured source directory', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  fixture.capture.reviewDirectory = fixture.sourceDirectory;
  await expect(Effect.runPromise(fixture.run())).rejects.toThrow('persistence failed');
  await expect(readFile(join(fixture.sourceDirectory, 'warmup.json'))).rejects.toThrow('ENOENT');
});
