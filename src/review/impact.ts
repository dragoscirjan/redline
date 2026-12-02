import { compileSchema, jsonBytes } from '../mcp/schema.ts';
import { object } from '../model-runtime/contracts.ts';
import { IMPACT_ANALYSIS_SCHEMA } from './generation-schema.ts';
import { parseFileReviewDocument } from './report.ts';
import { validateSourceEvidence } from './source-evidence.ts';
import type { AuthoritativeReviewContext, SourceEvidence } from './types.ts';
export interface FileImpactAnalysis {
  readonly status: 'checked' | 'partial' | 'not-applicable';
  readonly changedSymbols: readonly string[];
  readonly callers: readonly SourceEvidence[];
  readonly summary: string;
  readonly limitation: string;
  readonly indexQueryObserved: boolean;
}
const validate = compileSchema(IMPACT_ANALYSIS_SCHEMA, 32768);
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
  return { document: parseFileReviewDocument(JSON.stringify(document)), impact };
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
    if (caller.revision !== context.head) throw new Error('Impact caller must cite captured head');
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
