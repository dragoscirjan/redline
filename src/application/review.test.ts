import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { ReviewApplication, type ReviewRequest } from './review.ts';

describe('unconfigured review application', () => {
  it('rejects review requests without an explicitly configured application layer', async () => {
    const request: ReviewRequest = {
      repository: '/unused/repository',
      base: 'base',
      target: { kind: 'revision', head: 'head', comparison: 'direct' },
    };
    const review = Effect.gen(function* () {
      const application = yield* ReviewApplication;
      return yield* application.review(request);
    }).pipe(Effect.provide(ReviewApplication.layer));

    await expect(Effect.runPromise(review)).rejects.toThrow('requires trusted configuration');
  });
});
