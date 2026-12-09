import type { JsonObject } from '../model-runtime/types.ts';
import { MAX_FIX_PROMPT_CHARS, MAX_SUGGESTION_CHARS } from './remediation.ts';
/** Fixed generation constraints are a subset of the v4 contract, not a replacement for validation. */
const text = (maxLength = 2000, minLength = 1) => ({ type: 'string', minLength, maxLength });
const enumeration = (...values: string[]) => ({ type: 'string', enum: values });
const integer = (minimum = 1) => ({ type: 'integer', minimum });
const array = (items: JsonObject, maxItems: number) => ({ type: 'array', items, maxItems });
const object = (properties: Record<string, JsonObject>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const source = object({
  role: enumeration('missing-guard', 'caller-assumption', 'contract', 'schema', 'test-gap', 'impact-path'),
  revision: text(64),
  path: text(4096),
  startLine: integer(),
  endLine: integer(),
  evidence: text(4096, 0),
});
const graph = object({
  provider: text(64),
  providerVersion: text(128),
  snapshotRevision: text(64),
  capability: text(128),
  query: text(2000),
  relationship: text(256),
  resolution: enumeration('exact', 'approximate', 'unresolved'),
  graphFactDigest: text(71),
});
const finding = {
  title: text(200),
  dimensions: array(
    enumeration(
      'correctness',
      'security',
      'regression',
      'testing',
      'operational',
      'maintainability',
      'compatibility',
      'data-integrity',
      'architecture',
    ),
    9,
  ),
  category: enumeration('correctness', 'security', 'regression', 'testing', 'operational', 'maintainability'),
  classification: enumeration('defect', 'risk', 'test-gap', 'design-debt', 'question'),
  severity: enumeration('critical', 'high', 'medium', 'low'),
  confidence: { type: 'number', minimum: 0, maximum: 1 },
  side: enumeration('LEFT', 'RIGHT'),
  startLine: integer(),
  endLine: integer(),
  evidence: text(4096, 0),
  supportingEvidence: array(source, 12),
  graphReferences: array(graph, 8),
  impactPath: {
    ...object({
      status: enumeration('complete', 'partial', 'unresolved'),
      steps: array(
        object({
          from: text(),
          to: text(),
          relationship: text(),
          evidence: enumeration('source', 'graph'),
          referenceIndex: integer(0),
        }),
        16,
      ),
      limitation: text(500),
    }),
    // Partial/unresolved paths still require a nonempty limitation in authoritative validation.
    required: ['status', 'steps'],
  },
  behavioralContract: text(),
  failureScenario: text(),
  reachability: text(),
  rootCause: text(),
  impact: text(),
  blastRadius: text(),
  reversibility: enumeration('reversible', 'partially-reversible', 'irreversible', 'unknown'),
  assumptions: array(text(), 8),
  counterEvidence: array(text(), 8),
  uncertainty: text(),
  fix: text(),
  regressionTest: text(),
  verification: object({ status: { const: 'unverified', type: 'string' }, reason: text(500) }),
};

const reviewProperties = {
  version: { type: 'integer', const: 4 },
  fileId: { type: 'string', minLength: 6, maxLength: 6 },
  outcome: enumeration('clean', 'findings', 'omitted'),
  // Only omitted outcomes require a nonempty reason; the authoritative parser enforces that condition.
  reason: text(500, 0),
  contextRequests: array(object({ candidateIndex: integer(0), direction: enumeration('incoming', 'outgoing') }), 2),
  findings: array(
    {
      ...object({ ...finding, remediationStatus: enumeration('guidance', 'proposed'), suggestedChange: text(8192) }),
      required: [...Object.keys(finding), 'remediationStatus'],
    },
    10,
  ),
};
export const FINDING_TRIGGER_SCHEMA = object({
  side: finding.side,
  startLine: finding.startLine,
  endLine: finding.endLine,
  evidence: finding.evidence,
});
export const SOURCE_EVIDENCE_SCHEMA = source;
export const IMPACT_ANALYSIS_SCHEMA = object({
  status: enumeration('checked', 'partial', 'not-applicable'),
  changedSymbols: array(text(160), 32),
  callers: array({ ...source, properties: { ...source.properties, evidence: text(8192, 0) } }, 16),
  summary: text(2000, 0),
  limitation: text(500, 0),
});
export const DIRECT_REVIEW_GENERATION_SCHEMA: JsonObject = {
  // Candidate schemas are isolated by the report parser, not by whole-response SDK validation.
  ...object({ ...reviewProperties, findings: array({}, 10), impactAnalysis: IMPACT_ANALYSIS_SCHEMA }),
  required: [...Object.keys(reviewProperties).filter((key) => key !== 'reason'), 'impactAnalysis'],
};
/** Correction guidance uses one complete contract; SDK acceptance still isolates individual findings. */
export const REVIEW_CORRECTION_SCHEMA: JsonObject = {
  ...DIRECT_REVIEW_GENERATION_SCHEMA,
  properties: { ...reviewProperties, impactAnalysis: IMPACT_ANALYSIS_SCHEMA },
};
export const PUBLISHED_FINDING_SCHEMA = {
  ...object({
    ...finding,
    behavioralContract: text(4096),
    failureScenario: text(4096),
    reachability: text(4096),
    rootCause: text(4096),
    impact: text(4096),
    blastRadius: text(4096),
    uncertainty: text(4096),
    fix: text(4096),
    regressionTest: text(4096),
    graphReferences: array({ ...graph, properties: { ...graph.properties, query: text(2048) } }, 8),
    impactPath: {
      ...finding.impactPath,
      properties: { ...finding.impactPath.properties, limitation: text(2048) },
      required: ['status', 'steps'],
    },
    verification: object({ status: { const: 'unverified', type: 'string' }, reason: text(1024) }),
    remediationStatus: enumeration('guidance', 'proposed'),
    id: text(26),
    fixPrompt: text(MAX_FIX_PROMPT_CHARS),
    suggestion: text(MAX_SUGGESTION_CHARS),
  }),
  required: [...Object.keys(finding), 'remediationStatus', 'id', 'fixPrompt'],
};
export const FILE_REVIEW_GENERATION_SCHEMA: JsonObject = {
  ...object(reviewProperties),
  required: Object.keys(reviewProperties).filter((key) => key !== 'reason'),
};
