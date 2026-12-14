import { Effect } from 'effect';
import { compileSchema, jsonBytes } from '../mcp/schema.ts';
import { object } from '../model-runtime/contracts.ts';
import { FINDING_TRIGGER_SCHEMA, IMPACT_ANALYSIS_SCHEMA, SOURCE_EVIDENCE_SCHEMA } from './generation-schema.ts';
import { parseFileReviewDocument } from './report.ts';
import { SourceEvidenceFailure, validateSourceEvidence } from './source-evidence.ts';
import type { AuthoritativeReviewContext, ReviewFinding, SourceEvidence } from './types.ts';
export interface FileImpactAnalysis {
  readonly status: 'checked' | 'partial' | 'not-applicable';
  readonly changedSymbols: readonly string[];
  readonly callers: readonly SourceEvidence[];
  readonly summary: string;
  readonly limitation: string;
  readonly indexQueryObserved: boolean;
}
const validate = Effect.runSync(compileSchema(IMPACT_ANALYSIS_SCHEMA, 32768));
const validateCitation = Effect.runSync(compileSchema(SOURCE_EVIDENCE_SCHEMA, 65536));
const validateTrigger = Effect.runSync(compileSchema(FINDING_TRIGGER_SCHEMA, 4096));
/** Independently valid citation shapes can guide correction of an otherwise rejected document. */
export function impactCitationCandidates(value: unknown): readonly { target: string; evidence: SourceEvidence }[] {
  jsonBytes(value, 1048576);
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !('impactAnalysis' in value)) return [];
  const impact = value.impactAnalysis;
  if (impact === null || typeof impact !== 'object' || Array.isArray(impact) || !('callers' in impact)) return [];
  if (!Array.isArray(impact.callers) || impact.callers.length > 16) return [];
  return impact.callers.flatMap((citation, index) =>
    validateCitation(citation)
      ? [{ target: `impactAnalysis.callers[${index}]`, evidence: citation as SourceEvidence }]
      : [],
  );
}

export interface CandidateTrigger {
  readonly index: number;
  readonly trigger: Pick<ReviewFinding, 'side' | 'startLine' | 'endLine' | 'evidence'>;
}
export interface CandidateCitationContext {
  readonly citations: readonly { readonly target: string; readonly evidence: SourceEvidence }[];
  readonly triggers: readonly CandidateTrigger[];
}

function findingCitationCandidates(findings: unknown, indexes?: readonly number[]): CandidateCitationContext {
  const citations: { target: string; evidence: SourceEvidence }[] = [];
  const triggers: CandidateTrigger[] = [];
  if (!Array.isArray(findings) || findings.length > 10) return { citations, triggers };
  for (const candidateIndex of indexes ?? findings.map((_, index) => index)) {
    const raw: unknown = findings[candidateIndex];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
    if ('side' in raw && 'startLine' in raw && 'endLine' in raw && 'evidence' in raw) {
      const trigger = { side: raw.side, startLine: raw.startLine, endLine: raw.endLine, evidence: raw.evidence };
      if (validateTrigger(trigger))
        triggers.push({ index: candidateIndex, trigger: trigger as CandidateTrigger['trigger'] });
    }
    const evidence: unknown = 'supportingEvidence' in raw ? raw.supportingEvidence : undefined;
    if (!Array.isArray(evidence) || evidence.length > 12) continue;
    for (const [index, citation] of evidence.entries()) {
      if (validateCitation(citation))
        citations.push({
          target: `findings[${candidateIndex}].supportingEvidence[${index}]`,
          evidence: citation as SourceEvidence,
        });
    }
  }
  return { citations, triggers };
}

/** These independently checked fields provide context only; the entire rejected document stays invalid. */
export function reviewCitationCandidates(value: unknown): CandidateCitationContext {
  const impact = impactCitationCandidates(value);
  const findings = findingCitationCandidates(
    Array.isArray(value)
      ? value
      : value !== null && typeof value === 'object' && 'findings' in value
        ? value.findings
        : [value],
  );
  return { citations: [...impact, ...findings.citations], triggers: findings.triggers };
}

export function parseImpactCandidate(value: unknown) {
  jsonBytes(value, 1048576);
  const input = object(value, 'invalid-response');
  if (!validate(input.impactAnalysis)) throw new Error('Direct review requires valid impactAnalysis');
  // The closed runtime schema establishes the model-report shape, not its source claims.
  const impact = input.impactAnalysis as Omit<FileImpactAnalysis, 'indexQueryObserved'>;
  if (impact.status === 'partial' && impact.limitation.length === 0)
    throw new Error('Partial impact analysis requires a limitation');
  if (impact.status === 'not-applicable' && (impact.changedSymbols.length > 0 || impact.callers.length > 0))
    throw new Error('Non-applicable impact cannot claim symbols or callers');
  const document = { ...input };
  delete document.impactAnalysis;
  const parsed = parseFileReviewDocument(JSON.stringify(document));
  const context = findingCitationCandidates(
    input.findings,
    parsed.rejectedCandidates.map((rejected) => rejected.index),
  );
  return { document: parsed, impact, additionalCitations: context.citations, rejectedTriggers: context.triggers };
}
/** Adapted from the parked impact validator, without harness telemetry or filesystem authority. */
export function validateImpact(
  impact: Omit<FileImpactAnalysis, 'indexQueryObserved'>,
  context: AuthoritativeReviewContext,
  indexerReady: boolean,
  indexQueryObserved: boolean,
  indexerSelected = false,
): FileImpactAnalysis {
  for (const caller of impact.callers) {
    if (caller.revision !== context.head) throw new SourceEvidenceFailure('head-revision-invalid');
    validateSourceEvidence(caller, context);
  }
  const missingQuery = indexerReady && !indexQueryObserved && impact.status === 'checked';
  const unavailable = indexerSelected && !indexerReady && impact.status === 'checked';
  return {
    ...impact,
    indexQueryObserved,
    ...(unavailable
      ? {
          status: 'partial' as const,
          summary: 'The selected indexer was unavailable; this file used captured-source analysis only.',
          limitation:
            'The selected indexer was unavailable. Captured-source analysis does not establish indexed caller coverage.',
        }
      : missingQuery
        ? {
            status: 'partial' as const,
            summary:
              'The selected indexer query was not observed in this file conversation; indexed impact checking is incomplete.',
            limitation:
              'No successful selected-indexer query was observed. Caller citations do not prove complete caller coverage.',
          }
        : {}),
  };
}
