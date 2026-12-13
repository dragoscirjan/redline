/** Established neutral finding/synthesis contracts, without archived executors or runtime validators. */
import type { CodeContextGraphReference } from '../code-context/provider.ts';
import type { ConversationToolDiagnostic, ModelRejection, ModelResponse } from '../model-runtime/types.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import type { FileImpactAnalysis } from './impact.ts';

export type FindingScope = 'defects' | 'defects-and-risks';

export type FindingCategory = 'correctness' | 'security' | 'regression' | 'testing' | 'operational' | 'maintainability';
export type ReviewDimension = FindingCategory | 'compatibility' | 'data-integrity' | 'architecture';
export type FindingClassification = 'defect' | 'risk' | 'test-gap' | 'design-debt' | 'question';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';
export type FindingSide = 'LEFT' | 'RIGHT';
export type EvidenceRole = 'missing-guard' | 'caller-assumption' | 'contract' | 'schema' | 'test-gap' | 'impact-path';
export type FindingReversibility = 'reversible' | 'partially-reversible' | 'irreversible' | 'unknown';
export type FindingVerificationStatus = 'unverified' | 'confirmed' | 'rejected' | 'inconclusive';
export type RemediationStatus = 'guidance' | 'proposed' | 'applicable' | 'verified' | 'rejected';

export interface SourceEvidence {
  readonly role: EvidenceRole;
  readonly revision: string;
  readonly path: string;
  /** Inclusive, source-resolved range; interior lines have no claimed text in this contract. */
  readonly startLine: number;
  readonly endLine: number;
  /** Exact content of startLine at revision/path; not a claim about the full range. */
  readonly evidence: string;
}

export type GraphReference = Readonly<CodeContextGraphReference>;

export type ImpactPathStatus = 'complete' | 'partial' | 'unresolved';

export interface ImpactPathStep {
  readonly from: string;
  readonly to: string;
  readonly relationship: string;
  readonly evidence: 'source' | 'graph';
  /** Index into supportingEvidence or graphReferences according to evidence. */
  readonly referenceIndex: number;
}

export interface ImpactPath {
  readonly status: ImpactPathStatus;
  readonly steps: readonly ImpactPathStep[];
  readonly limitation?: string | undefined;
}

export interface FindingVerification {
  readonly status: FindingVerificationStatus;
  readonly reason: string;
}

export interface ReviewFinding {
  readonly title: string;
  readonly dimensions: readonly ReviewDimension[];
  readonly category: FindingCategory;
  readonly classification: FindingClassification;
  readonly severity: FindingSeverity;
  readonly confidence: number;
  readonly side: FindingSide;
  /** Both trigger endpoints must be changed lines of this side. */
  readonly startLine: number;
  readonly endLine: number;
  /** Exact content of trigger startLine without its diff marker. */
  readonly evidence: string;
  readonly supportingEvidence: readonly SourceEvidence[];
  readonly graphReferences: readonly GraphReference[];
  readonly impactPath: ImpactPath;
  readonly behavioralContract: string;
  readonly failureScenario: string;
  readonly reachability: string;
  readonly rootCause: string;
  readonly impact: string;
  readonly blastRadius: string;
  readonly reversibility: FindingReversibility;
  readonly assumptions: readonly string[];
  readonly counterEvidence: readonly string[];
  readonly uncertainty: string;
  readonly fix: string;
  readonly regressionTest: string;
  readonly verification: FindingVerification;
  readonly remediationStatus: RemediationStatus;
  readonly suggestedChange?: string | undefined;
}

export interface ValidatedFinding extends ReviewFinding {
  readonly id: string;
}

/** A source-validated finding enriched for publication and remediation. */
export interface PublishedFinding extends Omit<ValidatedFinding, 'suggestedChange'> {
  readonly suggestion?: string | undefined;
  readonly fixPrompt: string;
}

export interface RejectedCandidate {
  readonly index: number;
  readonly stage: 'parse' | 'validation' | 'verification';
  readonly code: string;
  readonly reason: string;
}

export interface PullRequestFinding extends PublishedFinding {
  readonly triggerFileId: string;
  readonly triggerPath: string;
}

export interface ReviewSynthesisGroup {
  readonly id: string;
  readonly rootCause: string;
  readonly status: 'coherent' | 'conflict';
  readonly triggers: readonly {
    readonly fileId: string;
    readonly findingId: string;
    readonly path: string;
    readonly side: FindingSide;
    readonly startLine: number;
    readonly endLine: number;
  }[];
  readonly supportingEvidence: readonly SourceEvidence[];
  readonly representative: { readonly fileId: string; readonly findingId: string } | null;
}

export interface ReviewSynthesisDecision {
  readonly fileId: string;
  readonly findingId: string;
  readonly groupId: string;
  readonly status: 'publish' | 'duplicate' | 'conflict' | 'file-budget' | 'comment-budget' | 'unverified';
  readonly reason: string;
}

export interface ReviewSynthesis {
  readonly version: 1;
  readonly groups: readonly ReviewSynthesisGroup[];
  readonly decisions: readonly ReviewSynthesisDecision[];
  readonly budgets: { readonly fileReviews: number; readonly inlineComments: number };
}

export interface ReviewAttemptDiagnostic {
  readonly stage:
    | 'budget'
    | 'binding'
    | 'source'
    | 'prompt'
    | 'model'
    | 'conversation'
    | 'document'
    | 'evidence'
    | 'impact'
    | 'validation'
    | 'remediation'
    | 'unknown';
  readonly code: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly rejection?: ModelRejection;
  readonly rejections?: readonly ModelRejection[];
  readonly tool?: ConversationToolDiagnostic;
  readonly budget?: import('../application/budget.ts').BudgetDiagnostic;
}
export interface ReviewAttempt {
  /** Optional for older reports. Counts requests admitted by the shared budget. */
  readonly modelRequests?: number;
  readonly maxOutputTokens?: number;
  readonly number: number;
  readonly kind?: 'initial' | 'correction' | 'retry';
  readonly timeoutMs: number | null;
  readonly elapsedMs: number | null;
  readonly outcome: string;
  readonly usage: ModelResponse['usage'] | null;
  readonly nativeFinish: string | null;
  readonly error?: string | undefined;
  readonly failure?: ReviewAttemptDiagnostic | undefined;
}
export interface FileReviewRecord {
  readonly version: 6;
  readonly fileId: string;
  readonly path: string;
  readonly bindingId: string;
  readonly sourceDigest?: string | undefined;
  readonly impactAnalysis?: FileImpactAnalysis | undefined;
  readonly outcome: 'clean' | 'findings' | 'omitted';
  readonly reason?: string | undefined;
  readonly findings: readonly PublishedFinding[];
  readonly rejectedCandidates: readonly RejectedCandidate[];
  readonly attempts: readonly ReviewAttempt[];
  readonly context: { readonly status: 'partial'; readonly provider: 'static-head'; readonly relatedSpans: number };
}
export interface ReviewExcludedFile {
  readonly fileId: string;
  readonly path: string;
  readonly reason: string;
}
export type ReviewCoverageStatus = 'not-applicable' | 'completed' | 'incomplete' | 'unavailable';

export interface ReviewCoverageFacet {
  readonly status: ReviewCoverageStatus;
  readonly required: boolean;
  readonly reason: string;
}

export interface ReviewFileCoverage extends ReviewCoverageFacet {
  readonly considered: readonly string[];
  readonly omitted: readonly string[];
  /** Stable legacy path list retained for version-2 PR review compatibility. */
  readonly excluded: readonly string[];
  /** Additive reason-bearing detail for trusted-policy exclusions. */
  readonly excludedDetails?: readonly ReviewExcludedFile[];
}

export interface ReviewSpecialistCoverage extends ReviewCoverageFacet {
  readonly id: string;
}

export interface ReviewInspectionCoverage extends ReviewCoverageFacet {
  readonly kind: 'tests' | 'contracts' | 'schemas' | 'configuration';
}

export interface ReviewContextSourceCoverage extends ReviewCoverageFacet {
  readonly source: 'diff' | 'base-source' | 'head-source' | 'indexed-context';
}

export interface ReviewCodeIntelligenceCoverage extends ReviewCoverageFacet {
  readonly provider: { readonly id: string; readonly version: string } | null;
  readonly baseSnapshot: string;
  readonly headSnapshot: string;
  readonly capabilities: readonly string[];
  readonly cache: 'restored' | 'built' | 'unknown' | 'not-applicable';
  readonly diagnostics: readonly string[];
}

export interface ReviewRelationshipCoverage {
  readonly sourceConfirmed: number;
  readonly providerDerived: number;
  readonly providerDisagreement: readonly string[];
  readonly unresolvedSymbols: readonly string[];
  readonly unsupportedLanguages: readonly string[];
  readonly dynamicBehaviorUncertainty: readonly string[];
}

export interface PullRequestReviewCoverage {
  readonly files: ReviewFileCoverage;
  readonly changedSymbols: ReviewCoverageFacet;
  readonly contextSources: readonly ReviewContextSourceCoverage[];
  readonly specialists: readonly ReviewSpecialistCoverage[];
  readonly verification?: ReviewCoverageFacet | undefined;
  readonly followUp?: ReviewCoverageFacet | undefined;
  readonly publication?: ReviewCoverageFacet | undefined;
  readonly inspections: readonly ReviewInspectionCoverage[];
  readonly codeIntelligence: ReviewCodeIntelligenceCoverage;
  readonly graphQueries: readonly ReviewCoverageFacet[];
  readonly impactTraversals: readonly ReviewCoverageFacet[];
  readonly relationships: ReviewRelationshipCoverage;
  readonly truncation: ReviewCoverageFacet;
  readonly rejectedCandidates: number;
  /** Successful verifier falsifications/duplicates, not required-coverage failures. */
  readonly verificationRejections?: number | undefined;
  readonly remediation: ReviewCoverageFacet;
  readonly fixVerification: ReviewCoverageFacet;
  readonly budgets: {
    readonly maximumFindingsPerFile: number;
    readonly indexedContextBytes: number;
    readonly indexedContextSpans: number;
  };
}

export interface ReviewLimitation {
  readonly code: string;
  readonly required: boolean;
  readonly message: string;
}

export type PullRequestVerdictStatus =
  'mergeable' | 'mergeable-after-verified-fixes' | 'human-decision-required' | 'inconclusive' | 'blocked';

export interface PullRequestVerdict {
  readonly status: PullRequestVerdictStatus;
  readonly reasons: readonly string[];
}

export interface ReviewDocument {
  readonly version: 4;
  readonly kind: 'local-review';
  readonly status: 'completed' | 'incomplete' | 'failed' | 'cancelled' | 'deadline-exhausted';
  readonly identity: { readonly repository: string; readonly base: string; readonly head: string };
  readonly runtime: {
    readonly kind: 'direct-sdk-effect';
    readonly bindings: readonly {
      readonly id: string;
      readonly driver: string;
      readonly protocol: string;
      readonly provider: string;
      readonly model: string;
    }[];
  };
  readonly policy: { readonly id: string; readonly digest: string };
  readonly findingScope: FindingScope;
  readonly records: readonly FileReviewRecord[];
  readonly findings: readonly PullRequestFinding[];
  readonly synthesis: ReviewSynthesis;
  readonly coverage: PullRequestReviewCoverage & {
    readonly complete: boolean;
    readonly manifestFiles: number;
    readonly reviewedFiles: number;
    readonly omittedFiles: number;
    readonly excludedFiles: readonly { readonly fileId: string; readonly path: string; readonly reason: string }[];
    readonly capture: import('../revision-source/types.ts').CaptureCoverage | null;
  };
  readonly warmup: import('./warmup-report.ts').WarmupReport | null;
  readonly usage: import('../application/budget.ts').BudgetSnapshot;
  readonly cache: { readonly status: 'disabled' };
  readonly verification: 'disabled';
  readonly limitations: readonly ReviewLimitation[];
  readonly verdict: PullRequestVerdict;
  readonly base: string;
  readonly head: string;
  readonly rejectedCandidates: readonly (RejectedCandidate & { readonly fileId: string; readonly path: string })[];
  readonly files: readonly {
    readonly fileId: string;
    readonly path: string;
    readonly outcome: string;
    readonly findingIds: readonly string[];
    readonly rejectedCandidates: number;
  }[];
  readonly legacySummaryVersion: 4;
}
export type ReviewReport = ReviewDocument;
export interface CapturedSource {
  readonly revision: string;
  readonly path: string;
  readonly text: string;
}

/** Constructed by the capture loader, never by model output. */
export interface AuthoritativeReviewContext {
  readonly file: {
    readonly id: string;
    readonly oldPath: string | null;
    readonly newPath: string | null;
    readonly binary: boolean;
    readonly reviewed: boolean;
  };
  readonly diff: string;
  readonly findingScope: FindingScope;
  readonly base: string;
  readonly head: string;
  readonly sources: readonly CapturedSource[];
}
export interface FileReviewInput {
  readonly capture: CapturedRevision;
  readonly fileId: string;
}
