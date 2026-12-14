import { Effect } from 'effect';
import { expect, it } from 'vitest';
import {
  MAX_REVIEW_ELIGIBILITY_BYTES,
  decideReviewEligibility,
  parseReviewEligibilityPolicy,
} from './review-eligibility.ts';

it.each([
  ['{', 'review eligibility policy must be valid JSON'],
  ['null', 'review eligibility policy must be an object'],
  [JSON.stringify({ version: 2, include: [], exclude: [] }), 'review eligibility policy uses an unsupported version'],
  [JSON.stringify({ version: 1, include: ['../private'], exclude: [] }), 'include[0] contains an invalid path segment'],
  [
    JSON.stringify({ version: 1, include: ['src/a**'], exclude: [] }),
    'include[0] supports ** only as a complete path segment',
  ],
  [
    JSON.stringify({ version: 1, include: [], exclude: [{ pattern: '**', reason: ' unsafe ' }] }),
    'exclude[0].reason is invalid',
  ],
  [' '.repeat(MAX_REVIEW_ELIGIBILITY_BYTES + 1), 'review eligibility policy exceeds its byte limit'],
])('returns invalid policy input as a recoverable failure: %#', (raw, message) => {
  const result = Effect.runSync(Effect.result(parseReviewEligibilityPolicy(raw)));
  expect(result).toMatchObject({ _tag: 'Failure', failure: { message: message } });
});

it('preserves trusted rule order and keeps changes to the policy reviewable', () => {
  const policy = Effect.runSync(
    parseReviewEligibilityPolicy(
      JSON.stringify({
        version: 1,
        include: ['src/**'],
        exclude: [{ pattern: 'src/generated/**', reason: 'generated source' }],
      }),
    ),
  );
  expect(decideReviewEligibility(['src/index.ts'], policy)).toEqual({ reviewed: true, reason: null });
  expect(decideReviewEligibility(['src/generated/index.ts'], policy)).toEqual({
    reviewed: false,
    reason: 'generated source',
  });
  expect(decideReviewEligibility(['.redline/review-eligibility.json'], policy)).toEqual({
    reviewed: true,
    reason: null,
  });
});
