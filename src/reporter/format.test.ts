import { Effect } from 'effect';
import { expect, it } from 'vitest';
import type { ValidatedReviewProjection } from '../review/validated-report.ts';
import { formatCliReview } from './cli/format.ts';
import { boundedOutput } from './text.ts';

it('rejects forged projection handles through the recoverable formatter error channel', () => {
  const forged = {} as ValidatedReviewProjection;
  const result = Effect.runSync(Effect.result(formatCliReview(forged)));
  expect(result).toMatchObject({
    _tag: 'Failure',
    failure: { message: 'Expected a core-validated review projection' },
  });
});

it('returns oversized presentation output as a recoverable failure', () => {
  const result = Effect.runSync(Effect.result(boundedOutput('x'.repeat(16 * 1024 * 1024 + 1))));
  expect(result).toMatchObject({ _tag: 'Failure', failure: { message: 'Review presentation byte limit' } });
});
