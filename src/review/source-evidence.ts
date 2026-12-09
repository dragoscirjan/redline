import type { AuthoritativeReviewContext, SourceEvidence } from './types.ts';

const evidenceFailures = {
  'revision-invalid': 'Supporting evidence revision is not captured',
  'head-revision-invalid': 'Impact caller must cite captured head',
  'span-invalid': 'Supporting evidence span is invalid',
  'source-unavailable': 'Supporting evidence differs from captured source',
  'evidence-mismatch': 'Supporting evidence differs from captured source',
  'evidence-multiline': 'Supporting evidence differs from captured source',
  'evidence-whitespace': 'Supporting evidence differs from captured source',
  'evidence-line-number': 'Supporting evidence differs from captured source',
} as const;

/** Fixed diagnostics identify the failed check without retaining source or model prose. */
export class SourceEvidenceFailure extends Error {
  readonly code: keyof typeof evidenceFailures;
  constructor(code: keyof typeof evidenceFailures) {
    super(evidenceFailures[code]);
    this.code = code;
  }
}

export interface CitationCorrection {
  readonly target: string;
  readonly revision: string;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly lineAtStart?: string;
  readonly leadingWhitespace?: number;
  readonly matchingLines: readonly number[];
  readonly firstLineMatches?: { readonly evidence: string; readonly matchingLines: readonly number[] };
  readonly sourceMatches: boolean;
  readonly side?: 'LEFT' | 'RIGHT';
  readonly startLineChanged?: boolean;
  readonly endLineChanged?: boolean;
}

/** Supply bounded captured data for model correction, never automatically accept a citation. */
export function citationCorrections(
  citations: readonly {
    readonly target: string;
    readonly evidence: SourceEvidence;
    readonly side?: 'LEFT' | 'RIGHT';
    readonly changedLines?: ReadonlyMap<number, string>;
  }[],
  context: AuthoritativeReviewContext,
): readonly CitationCorrection[] {
  const corrections: CitationCorrection[] = [];
  const matching: CitationCorrection[] = [];
  for (const { target, evidence, side, changedLines } of citations) {
    if (corrections.length === 4) break;
    let sourceMatches = true;
    try {
      validateSourceEvidence(evidence, context);
    } catch (error) {
      if (!(error instanceof SourceEvidenceFailure)) throw error;
      sourceMatches = false;
    }
    const invalid =
      !sourceMatches ||
      (changedLines !== undefined && (!changedLines.has(evidence.startLine) || !changedLines.has(evidence.endLine)));
    if (!invalid && matching.length === 4) continue;
    const source = context.sources.find(
      (source) => source.path === evidence.path && source.revision === evidence.revision,
    );
    if (source === undefined) continue;
    const lines = source.text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const lineAtStart = lines[evidence.startLine - 1];
    const matchingLines: number[] = [];
    const firstLine = evidence.evidence.includes('\n') ? evidence.evidence.split('\n', 1)[0] : undefined;
    const firstLineMatches: number[] = [];
    const lookupFirstLine = firstLine !== undefined && firstLine.length > 0 && firstLine.length <= 4096;
    const eligible = changedLines ?? lines.entries();
    for (const [index, line] of eligible) {
      const lineNumber = changedLines === undefined ? index + 1 : index;
      if (line === evidence.evidence && matchingLines.length < 3) matchingLines.push(lineNumber);
      if (lookupFirstLine && line === firstLine && firstLineMatches.length < 3) firstLineMatches.push(lineNumber);
      if (matchingLines.length === 3 || firstLineMatches.length === 3) break;
    }
    (invalid ? corrections : matching).push({
      target,
      revision: source.revision,
      path: source.path,
      startLine: evidence.startLine,
      endLine: evidence.endLine,
      ...(lineAtStart === undefined || lineAtStart.length > 4096
        ? {}
        : {
            lineAtStart,
            leadingWhitespace: lineAtStart.length - lineAtStart.trimStart().length,
          }),
      matchingLines,
      ...(lookupFirstLine && firstLineMatches.length > 0
        ? { firstLineMatches: { evidence: firstLine, matchingLines: firstLineMatches } }
        : {}),
      sourceMatches,
      ...(side === undefined ? {} : { side }),
      ...(changedLines === undefined
        ? {}
        : {
            startLineChanged: changedLines.has(evidence.startLine),
            endLineChanged: changedLines.has(evidence.endLine),
          }),
    });
  }
  return [...corrections, ...matching].slice(0, 4);
}

/** Resolve a citation from already bounded, fingerprint-checked captured source. */
export function validateSourceEvidence(evidence: SourceEvidence, context: AuthoritativeReviewContext): void {
  if (evidence.revision !== context.base && evidence.revision !== context.head)
    throw new SourceEvidenceFailure('revision-invalid');
  if (
    !Number.isSafeInteger(evidence.startLine) ||
    evidence.startLine < 1 ||
    !Number.isSafeInteger(evidence.endLine) ||
    evidence.endLine < evidence.startLine
  )
    throw new SourceEvidenceFailure('span-invalid');
  const source = context.sources.find(
    (source) => source.path === evidence.path && source.revision === evidence.revision,
  );
  const lines = source?.text.split('\n');
  const length = lines?.at(-1) === '' ? lines.length - 1 : lines?.length;
  if (lines === undefined || length === undefined) throw new SourceEvidenceFailure('source-unavailable');
  if (evidence.endLine > length) throw new SourceEvidenceFailure('span-invalid');
  const expected = lines[evidence.startLine - 1];
  if (expected !== evidence.evidence) {
    if (evidence.evidence.includes('\n')) throw new SourceEvidenceFailure('evidence-multiline');
    if (expected?.trim() === evidence.evidence.trim()) throw new SourceEvidenceFailure('evidence-whitespace');
    if (lines.some((line, index) => index < length && line === evidence.evidence))
      throw new SourceEvidenceFailure('evidence-line-number');
    throw new SourceEvidenceFailure('evidence-mismatch');
  }
}
