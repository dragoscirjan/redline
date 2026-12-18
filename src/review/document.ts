import { Effect } from 'effect';
import { compileSchema, jsonBytes } from '../mcp/schema.ts';
import { MODEL_REJECTION_SUBCODES, TOOL_FAILURE_CODES } from '../model-runtime/types.ts';
import { IMPACT_ANALYSIS_SCHEMA, PUBLISHED_FINDING_SCHEMA, SOURCE_EVIDENCE_SCHEMA } from './generation-schema.ts';
import { FILE_REVIEW_DOCUMENT_VERSION, parseFileReviewDocument } from './report.ts';
import type { ReviewDocument } from './types.ts';
import { warmupReportSchema } from './warmup-report.ts';
const text = (maxLength = 4096) => ({ type: 'string', maxLength });
const count = (maximum = 1000000000) => ({ type: 'integer', minimum: 0, maximum });
const array = (items: object, maxItems = 20000) => ({ type: 'array', items, maxItems });
const object = (properties: Record<string, object>, optional: readonly string[] = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
  additionalProperties: false,
});
const boolean = { type: 'boolean' };
const tokenUsage = object(
  Object.fromEntries(
    ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'reasoningTokens'].map((key) => [
      key,
      { type: ['integer', 'null'], minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    ]),
  ),
);
const trigger = object({
  fileId: text(6),
  findingId: text(26),
  path: text(),
  side: { enum: ['LEFT', 'RIGHT'] },
  startLine: count(),
  endLine: count(),
});
const rejection = object(
  {
    subcode: { enum: [...MODEL_REJECTION_SUBCODES] },
    path: text(512),
    schemaPath: text(512),
    keyword: text(32),
    missingProperty: text(512),
  },
  ['path', 'schemaPath', 'keyword', 'missingProperty'],
);
const runLimits = object(
  {
    timeoutMs: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    maxModelCalls: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    // Accept the retired run-wide limit only when reading historical reports.
    maxToolCalls: count(Number.MAX_SAFE_INTEGER),
    maxOutputTokens: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    maxRequestBytes: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    maxResponseBytes: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    maxConversationBytes: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  },
  ['maxModelCalls', 'maxToolCalls', 'maxOutputTokens', 'maxRequestBytes', 'maxResponseBytes'],
);
const budgetDiagnostic = object({
  resource: {
    enum: [
      'model-calls',
      'tool-calls',
      'output-tokens',
      'request-bytes',
      'response-bytes',
      'conversation-bytes',
      'deadline',
    ],
  },
  scope: { enum: ['run', 'response', 'file', 'warmup'] },
  unit: { enum: ['tokens', 'calls', 'bytes', 'ms'] },
  limit: count(Number.MAX_SAFE_INTEGER),
  used: { type: 'number', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  reserved: count(Number.MAX_SAFE_INTEGER),
  requested: count(Number.MAX_SAFE_INTEGER),
});
const record = object(
  {
    version: { const: 6 },
    fileId: text(6),
    path: text(),
    bindingId: text(128),
    sourceDigest: text(64),
    impactAnalysis: {
      ...IMPACT_ANALYSIS_SCHEMA,
      properties: { ...IMPACT_ANALYSIS_SCHEMA.properties, indexQueryObserved: { type: 'boolean' } },
      required: [...IMPACT_ANALYSIS_SCHEMA.required, 'indexQueryObserved'],
    },
    outcome: { enum: ['clean', 'findings', 'omitted'] },
    reason: text(500),
    findings: array(PUBLISHED_FINDING_SCHEMA, 10),
    rejectedCandidates: array(
      object({
        index: count(9),
        stage: { enum: ['parse', 'validation', 'verification'] },
        code: text(128),
        reason: text(500),
      }),
      30,
    ),
    attempts: array(
      object(
        {
          modelRequests: count(Number.MAX_SAFE_INTEGER),
          maxOutputTokens: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
          number: count(Number.MAX_SAFE_INTEGER),
          kind: { enum: ['initial', 'correction', 'retry'] },
          timeoutMs: { ...count(Number.MAX_SAFE_INTEGER), type: ['integer', 'null'] },
          elapsedMs: { type: ['number', 'null'], minimum: 0 },
          usage: { ...tokenUsage, type: ['object', 'null'] },
          nativeFinish: { ...text(64), type: ['string', 'null'] },
          outcome: text(32),
          error: text(128),
          failure: object(
            {
              budget: budgetDiagnostic,
              httpStatus: { type: 'integer', minimum: 100, maximum: 599 },
              rejection,
              rejections: array(rejection, 8),
              tool: object({
                name: text(128),
                code: { enum: [...TOOL_FAILURE_CODES] },
              }),
              stage: {
                enum: [
                  'budget',
                  'binding',
                  'source',
                  'prompt',
                  'model',
                  'conversation',
                  'document',
                  'evidence',
                  'impact',
                  'validation',
                  'remediation',
                  'unknown',
                ],
              },
              code: text(128),
              retryable: boolean,
            },
            ['httpStatus', 'rejection', 'rejections', 'tool', 'budget'],
          ),
        },
        ['error', 'failure', 'kind', 'modelRequests', 'maxOutputTokens'],
      ),
      Number.MAX_SAFE_INTEGER,
    ),
    context: object({ status: { const: 'partial' }, provider: { const: 'static-head' }, relatedSpans: count(4) }),
  },
  ['reason', 'sourceDigest', 'impactAnalysis'],
);
const usage = object(
  {
    limits: runLimits,
    pendingOutputTokens: count(Number.MAX_SAFE_INTEGER),
    modelCalls: count(Number.MAX_SAFE_INTEGER),
    toolCalls: count(Number.MAX_SAFE_INTEGER),
    reservedOutputTokens: count(Number.MAX_SAFE_INTEGER),
    requestBytes: count(Number.MAX_SAFE_INTEGER),
    responseBytes: count(Number.MAX_SAFE_INTEGER),
    remainingMs: { type: 'number', minimum: 0 },
    usage: tokenUsage,
    unknownModelCalls: count(Number.MAX_SAFE_INTEGER),
    cost: { type: 'null' },
    cancelled: boolean,
    pendingModelCalls: count(Number.MAX_SAFE_INTEGER),
    peakConversationBytes: count(Number.MAX_SAFE_INTEGER),
  },
  ['limits', 'pendingOutputTokens'],
);
const publishedProperties = PUBLISHED_FINDING_SCHEMA.properties;
const synthesis = object({
  version: { const: 1 },
  groups: array(
    object({
      id: text(24),
      rootCause: text(),
      status: { enum: ['coherent', 'conflict'] },
      triggers: array(trigger, 5000),
      supportingEvidence: array(SOURCE_EVIDENCE_SCHEMA, 60000),
      representative: { ...object({ fileId: text(6), findingId: text(26) }), type: ['object', 'null'] },
    }),
    5000,
  ),
  decisions: array(
    object({
      fileId: text(6),
      findingId: text(26),
      groupId: text(24),
      status: { enum: ['publish', 'duplicate', 'conflict', 'file-budget', 'comment-budget', 'unverified'] },
      reason: text(),
    }),
    5000,
  ),
  budgets: object({ fileReviews: count(25), inlineComments: count(100) }),
});
const facetProperties = {
  status: { enum: ['not-applicable', 'completed', 'incomplete', 'unavailable'] },
  required: boolean,
  reason: text(),
};
const facet = object(facetProperties);
const excluded = object({ fileId: text(6), path: text(), reason: text() });
const semantic = {
  files: object({
    ...facetProperties,
    considered: array(text()),
    omitted: array(text()),
    excluded: array(text()),
    excludedDetails: array(excluded),
  }),
  changedSymbols: facet,
  contextSources: array(
    object({ ...facetProperties, source: { enum: ['diff', 'base-source', 'head-source', 'indexed-context'] } }),
    4,
  ),
  specialists: array(object({ ...facetProperties, id: text(128) }), 16),
  verification: facet,
  followUp: facet,
  publication: facet,
  inspections: array(
    object({ ...facetProperties, kind: { enum: ['tests', 'contracts', 'schemas', 'configuration'] } }),
    4,
  ),
  codeIntelligence: object({
    ...facetProperties,
    provider: { ...object({ id: text(128), version: text(128) }), type: ['object', 'null'] },
    baseSnapshot: text(64),
    headSnapshot: text(64),
    capabilities: array(text(128), 32),
    cache: { enum: ['restored', 'built', 'unknown', 'not-applicable'] },
    diagnostics: array(text(128), 32),
  }),
  graphQueries: array(facet, 32),
  impactTraversals: array(facet, 32),
  relationships: object({
    sourceConfirmed: count(),
    providerDerived: count(),
    providerDisagreement: array(text(), 32),
    unresolvedSymbols: array(text(), 32),
    unsupportedLanguages: array(text(), 32),
    dynamicBehaviorUncertainty: array(text(), 32),
  }),
  truncation: facet,
  rejectedCandidates: count(),
  verificationRejections: count(),
  remediation: facet,
  fixVerification: facet,
  budgets: object({
    maximumFindingsPerFile: count(10),
    indexedContextBytes: count(49152),
    indexedContextSpans: count(80000),
  }),
};
export const REVIEW_DOCUMENT_SCHEMA = object({
  version: { const: 4 },
  kind: { const: 'local-review' },
  status: { enum: ['completed', 'incomplete', 'failed', 'cancelled', 'deadline-exhausted'] },
  identity: object({ repository: text(), base: text(64), head: text(64) }),
  runtime: object({
    kind: { const: 'direct-sdk-effect' },
    bindings: array(
      object({ id: text(128), driver: text(32), protocol: text(64), provider: text(128), model: text(256) }),
      8,
    ),
  }),
  policy: object({ id: { enum: ['redline-file-review/v13', 'redline-file-review/v14'] }, digest: text(64) }),
  findingScope: { enum: ['defects', 'defects-and-risks'] },
  records: array(record),
  findings: array(
    {
      ...PUBLISHED_FINDING_SCHEMA,
      properties: { ...publishedProperties, triggerFileId: text(6), triggerPath: text() },
      required: [...PUBLISHED_FINDING_SCHEMA.required, 'triggerFileId', 'triggerPath'],
    },
    5000,
  ),
  synthesis,
  coverage: object({
    ...semantic,
    complete: boolean,
    manifestFiles: count(20000),
    reviewedFiles: count(20000),
    omittedFiles: count(20000),
    excludedFiles: array(object({ fileId: text(6), path: text(), reason: text() })),
    capture: {
      ...object({
        excludedUntrackedFiles: count(20000),
        omittedSourceFiles: count(20000),
        omittedRequiredSourceFiles: count(20000),
        omittedContextSourceFiles: count(20000),
        inertSymlinks: count(20000),
        inertSubmodules: count(20000),
      }),
      type: ['object', 'null'],
    },
  }),
  warmup: { ...warmupReportSchema, type: ['object', 'null'] },
  usage,
  cache: object({ status: { const: 'disabled' } }),
  verification: { const: 'disabled' },
  limitations: array(object({ code: text(128), required: boolean, message: text() }), 32),
  verdict: object({
    status: {
      enum: ['mergeable', 'mergeable-after-verified-fixes', 'human-decision-required', 'inconclusive', 'blocked'],
    },
    reasons: array(text(), 5000),
  }),
  base: text(64),
  head: text(64),
  legacySummaryVersion: { const: 4 },
  rejectedCandidates: array(
    object({
      index: count(9),
      stage: { enum: ['parse', 'validation', 'verification'] },
      code: text(128),
      reason: text(500),
      fileId: text(6),
      path: text(),
    }),
    200000,
  ),
  files: array(
    object({
      fileId: text(6),
      path: text(),
      outcome: { enum: ['clean', 'findings', 'omitted'] },
      findingIds: array(text(26), 10),
      rejectedCandidates: count(30),
    }),
  ),
});
const validate = Effect.runSync(compileSchema(REVIEW_DOCUMENT_SCHEMA, 131072));
function validatePublishedCandidates(fileId: string, findings: readonly unknown[]): void {
  // Conditional and cross-field v4 rules are outside the deliberately finite schema dialect.
  const parsed = parseFileReviewDocument(
    JSON.stringify({
      version: FILE_REVIEW_DOCUMENT_VERSION,
      fileId,
      outcome: findings.length === 0 ? 'clean' : 'findings',
      findings,
      contextRequests: [],
    }),
  );
  if (parsed.rejectedCandidates.length !== 0 || parsed.findings.length !== findings.length)
    throw new Error('Invalid published finding contract');
}
export function parseReviewDocument(value: unknown): ReviewDocument {
  jsonBytes(value, 16 * 1024 * 1024);
  if (!validate(value)) throw new Error('Invalid review artifact schema');
  // The closed runtime schema establishes the serialized interface, not source validity.
  const document = value as ReviewDocument;
  const capture = document.coverage.capture;
  if (
    capture !== null &&
    (capture.omittedSourceFiles !== capture.omittedRequiredSourceFiles + capture.omittedContextSourceFiles ||
      (document.coverage.complete && capture.omittedRequiredSourceFiles > 0))
  )
    throw new Error('Inconsistent capture coverage');
  for (const record of document.records)
    for (const attempt of record.attempts) {
      const budget = attempt.failure?.budget;
      if (budget === undefined) continue;
      const unit =
        budget.resource === 'deadline'
          ? 'ms'
          : budget.resource === 'output-tokens'
            ? 'tokens'
            : budget.resource.endsWith('-calls')
              ? 'calls'
              : 'bytes';
      if (
        attempt.failure?.stage !== 'budget' ||
        attempt.failure.code !== `budget-${budget.resource}` ||
        budget.unit !== unit ||
        budget.reserved > budget.used ||
        (unit !== 'ms' && !Number.isSafeInteger(budget.used)) ||
        (budget.resource !== 'output-tokens' && budget.reserved !== 0) ||
        ((budget.scope === 'file' || budget.scope === 'warmup') && budget.resource !== 'tool-calls') ||
        (budget.scope === 'response' &&
          (budget.resource !== 'output-tokens' || budget.requested !== 0 || budget.reserved !== 0))
      )
        throw new Error('Inconsistent budget diagnostic');
    }
  if ((document.usage.pendingOutputTokens ?? 0) > document.usage.reservedOutputTokens)
    throw new Error('Inconsistent budget snapshot');
  for (const record of document.records)
    validatePublishedCandidates(
      record.fileId,
      record.findings.map(({ id: _id, fixPrompt: _fixPrompt, suggestion: _suggestion, ...finding }) => finding),
    );
  document.findings.forEach(
    ({
      triggerFileId,
      triggerPath: _triggerPath,
      id: _id,
      fixPrompt: _fixPrompt,
      suggestion: _suggestion,
      ...finding
    }) => validatePublishedCandidates(triggerFileId, [finding]),
  );
  if (
    document.records.some((record) => record.outcome === 'omitted') &&
    (document.coverage.complete || document.coverage.files.status === 'completed')
  )
    throw new Error('Omitted required files cannot claim complete coverage');
  if (
    document.coverage.complete !== (document.status === 'completed') ||
    document.records.filter((record) => record.outcome !== 'omitted').length !== document.coverage.reviewedFiles ||
    document.records.filter((record) => record.outcome === 'omitted').length !== document.coverage.omittedFiles ||
    document.coverage.manifestFiles !== document.records.length + document.coverage.excludedFiles.length ||
    (document.coverage.complete &&
      (document.records.some((record) => record.rejectedCandidates.length > 0) || document.warmup?.gate !== 'ready'))
  )
    throw new Error('Inconsistent review coverage');
  return document;
}
