import type { AuthoritativeReviewContext, SourceEvidence } from './types.ts';

/** Resolve a citation from already bounded, fingerprint-checked captured source. */
export function validateSourceEvidence(evidence: SourceEvidence, context: AuthoritativeReviewContext): void {
  if (evidence.revision !== context.base && evidence.revision !== context.head)
    throw new Error('Supporting evidence revision is not captured');
  if (
    !Number.isSafeInteger(evidence.startLine) ||
    evidence.startLine < 1 ||
    !Number.isSafeInteger(evidence.endLine) ||
    evidence.endLine < evidence.startLine
  )
    throw new Error('Supporting evidence span is invalid');
  const source = context.sources.find(
    (source) => source.path === evidence.path && source.revision === evidence.revision,
  );
  const lines = source?.text.split('\n');
  const length = lines?.at(-1) === '' ? lines.length - 1 : lines?.length;
  if (
    lines === undefined ||
    length === undefined ||
    evidence.endLine > length ||
    lines[evidence.startLine - 1] !== evidence.evidence
  )
    throw new Error('Supporting evidence differs from captured source');
}
