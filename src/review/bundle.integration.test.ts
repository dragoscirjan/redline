import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { afterEach, expect, it } from 'vitest';
import { loadReviewBundle, loadAuthoritativeContext } from './bundle.ts';
import { finding } from './report.fixture.ts';
import { FileReviewValidator } from './report.ts';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function authorityFixture(baseText: string | null = 'one\ntwo\nreturn request;\n') {
  const root = await mkdtemp(join(tmpdir(), 'redline-authority-'));
  roots.push(root);
  const sourceDirectory = join(root, 'source');
  const reviewDirectory = join(root, 'bundle');
  await Promise.all([
    mkdir(sourceDirectory),
    mkdir(join(reviewDirectory, 'diffs'), { recursive: true }),
    mkdir(join(reviewDirectory, 'base-files'), { recursive: true }),
  ]);
  const base = 'a'.repeat(40),
    head = 'b'.repeat(40);
  const file = {
    id: '000001',
    status: 'M',
    oldPath: 'run.ts',
    newPath: 'run.ts',
    similarity: null,
    additions: 1,
    deletions: 1,
    binary: false,
    reviewed: true,
    exclusionReason: null,
    diffFile: 'diffs/000001.diff',
    baseFile: 'base-files/000001',
  };
  await Promise.all([
    writeFile(join(sourceDirectory, 'run.ts'), 'one\ntwo\nreturn retry(request);\n'),
    baseText === null ? Promise.resolve() : writeFile(join(reviewDirectory, 'base-files/000001'), baseText),
    writeFile(
      join(reviewDirectory, 'diffs/000001.diff'),
      '@@ -1,3 +1,3 @@\n one\n two\n-return request;\n+return retry(request);\n',
    ),
    writeFile(
      join(reviewDirectory, 'manifest.json'),
      JSON.stringify({
        version: 2,
        base,
        head,
        files: [file],
        eligibility: { version: 1, source: 'built-in', path: null, digest: null, includeRules: 0, excludeRules: 0 },
      }),
    ),
    writeFile(join(reviewDirectory, 'revisions.txt'), `base=${base}\nhead=${head}\n`),
  ]);
  const capture = {
    reviewDirectory,
    sourceDirectory,
    contextSnapshot: { repository: '/synthetic', base, head },
    dispose: async () => {},
  };
  const bundle = await Effect.runPromise(loadReviewBundle(capture), { signal: AbortSignal.timeout(2000) });
  return { root, sourceDirectory, reviewDirectory, base, head, file, bundle };
}

it('revalidates captured source when the same context effect runs again', async () => {
  const { bundle, file, sourceDirectory } = await authorityFixture();
  const context = loadAuthoritativeContext(bundle, file.id, 'defects', []);
  expect((await Effect.runPromise(context)).sources).toHaveLength(2);
  await writeFile(join(sourceDirectory, 'run.ts'), 'different');
  await expect(Effect.runPromise(context)).rejects.toThrow('Captured source changed');
});

it.each(['missing', 'oversized', 'binary'] as const)(
  'retains head authority when initial base text is %s',
  async (kind) => {
    const baseText = kind === 'missing' ? null : kind === 'binary' ? 'binary\0source' : 'x'.repeat(2 * 1024 * 1024 + 1);
    const { bundle, file, head } = await authorityFixture(baseText);
    const context = await Effect.runPromise(loadAuthoritativeContext(bundle, file.id, 'defects', []), {
      signal: AbortSignal.timeout(2000),
    });
    expect(context.sources).toMatchObject([{ revision: head, path: 'run.ts' }]);
    expect(new FileReviewValidator().validateFinding(finding(), context)).toHaveProperty('id');
  },
);

it.each(['missing', 'oversized', 'binary'] as const)(
  'rejects admitted base text that later becomes %s',
  async (kind) => {
    const { bundle, file, reviewDirectory } = await authorityFixture();
    const path = join(reviewDirectory, 'base-files/000001');
    if (kind === 'missing') await rm(path);
    else await writeFile(path, kind === 'binary' ? 'changed\0base' : 'x'.repeat(2 * 1024 * 1024 + 1));
    const code = kind === 'missing' ? 'ENOENT' : kind === 'binary' ? 'binary-source' : 'source-byte-limit';
    await expect(
      Effect.runPromise(loadAuthoritativeContext(bundle, file.id, 'defects', []), {
        signal: AbortSignal.timeout(2000),
      }),
    ).rejects.toMatchObject({ code });
  },
);

it('loads manifest-bound diff and base/head evidence without following links', async () => {
  const { root, sourceDirectory, bundle, file } = await authorityFixture();
  const context = await Effect.runPromise(loadAuthoritativeContext(bundle, file.id, 'defects', [finding()]), {
    signal: AbortSignal.timeout(2000),
  });
  expect(new FileReviewValidator().validateFinding(finding(), context).evidence).toBe('return retry(request);');
  const target = join(root, 'same-head-bytes');
  await writeFile(target, 'one\ntwo\nreturn retry(request);\n');
  await rm(join(sourceDirectory, 'run.ts'));
  await symlink(target, join(sourceDirectory, 'run.ts'));
  await expect(
    Effect.runPromise(loadAuthoritativeContext(bundle, file.id, 'defects', []), { signal: AbortSignal.timeout(2000) }),
  ).rejects.toMatchObject({
    code: 'symlink-denied',
  });
});
