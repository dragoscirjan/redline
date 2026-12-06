import type { RejectedCandidate, ReviewAttemptDiagnostic } from './types.ts';

function correction(candidate: RejectedCandidate): string {
  const reason = candidate.reason;
  if (reason.includes('suggestedChange'))
    return 'If there is no replacement, omit suggestedChange. Otherwise supply a non-empty valid replacement.';
  if (reason.includes('configured finding scope')) return 'Remove classifications outside the configured findingScope.';
  if (reason.includes('changed lines'))
    return 'Both trigger endpoints must be changed lines on the selected diff side.';
  if (reason.includes('evidence') || reason.includes('Evidence') || reason.includes('captured source'))
    return 'Resolve citations against captured source. Trigger evidence must match the authoritative diff byte for byte.';
  if (candidate.code === 'candidate-conflict') return 'Remove incompatible duplicate claims.';
  return 'Correct this candidate to the supplied schema, including all required fields and bounds.';
}

/** Feedback carries fixed instructions and candidate indices, never model prose, source or raw errors. */
export function reviewCorrectionFeedback(
  failure: ReviewAttemptDiagnostic,
  rejected: readonly RejectedCandidate[] = [],
  nativeFinish?: string | null,
): string {
  const hint =
    failure.code === 'model-incomplete' && nativeFinish === 'length'
      ? 'The output was truncated. Return a shorter complete document within the same output allowance.'
      : failure.stage === 'impact'
        ? 'Correct impactAnalysis and resolve its citations against captured source.'
        : 'Return a complete candidate document that satisfies the supplied schema.';
  return [
    'Review correction feedback',
    hint,
    ...rejected.slice(0, 10).map((candidate) => `Candidate ${candidate.index}: ${correction(candidate)}`),
    'If there is no replacement, omit suggestedChange. Never invent a replacement.',
    'You may withdraw unsupported candidates. Do not invent evidence or relax the trusted review policy, findingScope, source validation or tool permissions.',
  ].join('\n');
}
