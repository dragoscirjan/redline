import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { parseReviewManifest } from './bundle.ts';

it('returns invalid manifest fields through the typed failure channel', () => {
  const result = Effect.runSync(
    Effect.result(parseReviewManifest({ version: 2, base: 'bad', head: 'bad', files: [] })),
  );
  expect(result).toMatchObject({
    _tag: 'Failure',
    failure: { message: 'manifest.json base and head must be full commit identifiers' },
  });
});

it('retains the built-in eligibility metadata for legacy manifests', () => {
  const manifest = Effect.runSync(
    parseReviewManifest({ version: 1, base: 'a'.repeat(40), head: 'b'.repeat(40), files: [] }),
  );
  expect(manifest.eligibility).toEqual({
    version: 1,
    source: 'built-in',
    path: null,
    digest: null,
    includeRules: 0,
    excludeRules: 0,
  });
});
