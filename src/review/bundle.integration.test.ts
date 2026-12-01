import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { loadReviewBundle, loadAuthoritativeContext } from './bundle.ts';
import { finding } from './report.fixture.ts';
import { FileReviewValidator } from './report.ts';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
it('loads manifest-bound diff and base/head evidence without following links', async () => {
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
    writeFile(join(reviewDirectory, 'base-files/000001'), 'one\ntwo\nreturn request;\n'),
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
  const bundle = await loadReviewBundle(capture, AbortSignal.timeout(2000));
  const context = await loadAuthoritativeContext(bundle, file.id, 'defects', [finding()], AbortSignal.timeout(2000));
  expect(new FileReviewValidator().validateFinding(finding(), context).evidence).toBe('return retry(request);');
  await rm(join(sourceDirectory, 'run.ts'));
  await symlink(join(reviewDirectory, 'base-files/000001'), join(sourceDirectory, 'run.ts'));
  await expect(loadAuthoritativeContext(bundle, file.id, 'defects', [], AbortSignal.timeout(2000))).rejects.toThrow();
});
