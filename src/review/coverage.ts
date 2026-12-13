import type { CaptureCoverage } from '../revision-source/types.ts';
import type { ReviewBundle } from './bundle.ts';
import type { RelatedSpan } from './head-context.ts';
import type {
  FileReviewRecord,
  FindingClassification,
  PullRequestFinding,
  PullRequestReviewCoverage,
  PullRequestVerdict,
  ReviewCoverageFacet,
  ReviewLimitation,
} from './types.ts';
const facet = (status: ReviewCoverageFacet['status'], required: boolean, reason: string): ReviewCoverageFacet => ({
  status,
  required,
  reason,
});
export function reviewCoverage(
  bundle: ReviewBundle,
  records: readonly FileReviewRecord[],
  related: ReadonlyMap<string, readonly RelatedSpan[]>,
  complete: boolean,
  capture?: CaptureCoverage,
): PullRequestReviewCoverage {
  const omitted = records.filter((record) => record.outcome === 'omitted').map((record) => record.path);
  const excluded = bundle.manifest.files
    .filter((file) => !file.reviewed)
    .map((file) => ({
      fileId: file.id,
      path: file.newPath ?? file.oldPath ?? file.id,
      reason: file.exclusionReason ?? 'Excluded by capture policy',
    }));
  const rejectedCandidates = records.reduce((sum, record) => sum + record.rejectedCandidates.length, 0);
  const spans = [...related.values()].flat();
  const requiredSourceMissing =
    (capture?.omittedRequiredSourceFiles ?? 0) > 0 ||
    records.some((record) => record.outcome === 'omitted' && record.attempts.at(-1)?.failure?.stage === 'source');
  const contextSourceMissing = (capture?.omittedContextSourceFiles ?? 0) > 0;
  return {
    files: {
      ...facet(omitted.length === 0 ? 'completed' : 'incomplete', true, 'Required reviewable file coverage.'),
      considered: records.map((record) => record.path),
      omitted,
      excluded: excluded.map((file) => file.path),
      excludedDetails: excluded,
    },
    changedSymbols: facet('unavailable', false, 'No independently validated changed-symbol inventory.'),
    contextSources: [
      { source: 'diff', ...facet('completed', true, 'Authoritative captured base-to-head diffs.') },
      {
        source: 'base-source',
        ...facet(
          'completed',
          false,
          'Captured base source is used where available; missing required source omits the file.',
        ),
      },
      {
        source: 'head-source',
        ...facet(
          requiredSourceMissing ? 'unavailable' : contextSourceMissing ? 'incomplete' : 'completed',
          requiredSourceMissing,
          requiredSourceMissing
            ? 'Required changed-file source is unavailable; required reviews remain incomplete.'
            : contextSourceMissing
              ? 'Unrelated context source was omitted by capture limits; required file reviews can complete.'
              : 'Captured head source is authoritative; missing required source omits the file.',
        ),
      },
      {
        source: 'indexed-context',
        ...facet('incomplete', false, 'Bounded static-head lexical candidates, not an exhaustive dependency graph.'),
      },
    ],
    specialists: [
      {
        id: 'baseline-file-review',
        ...facet(
          complete ? 'completed' : 'incomplete',
          true,
          'Required file inspection, candidate validation and warmup coverage.',
        ),
      },
    ],
    verification: facet('not-applicable', false, 'Independent candidate verification is not enabled.'),
    followUp: facet(
      'not-applicable',
      false,
      'Action-owned follow-up is unavailable; unresolved requests omit the file.',
    ),
    publication: facet('not-applicable', false, 'Publication is not part of local review.'),
    inspections: ['tests', 'contracts', 'schemas', 'configuration'].map((kind) => ({
      kind: kind as 'tests' | 'contracts' | 'schemas' | 'configuration',
      ...facet('unavailable', false, 'Discovery does not independently attest exhaustive inspection.'),
    })),
    codeIntelligence: {
      ...facet('incomplete', false, 'Bounded static-head lexical discovery only.'),
      provider: { id: 'static-head', version: '1' },
      baseSnapshot: bundle.manifest.base,
      headSnapshot: bundle.manifest.head,
      capabilities: ['literal-import-candidates'],
      cache: 'not-applicable',
      diagnostics: ['static-head-context'],
    },
    graphQueries: [facet('unavailable', false, 'No action-produced graph facts are supplied to this review.')],
    impactTraversals: [
      facet('unavailable', false, 'Model-led source analysis is not an independently attested traversal inventory.'),
    ],
    relationships: {
      // Valid source citations do not attest the relationships claimed between them.
      sourceConfirmed: 0,
      providerDerived: 0,
      providerDisagreement: [],
      unresolvedSymbols: [],
      unsupportedLanguages: [],
      dynamicBehaviorUncertainty: ['Static import discovery does not prove execution relationships.'],
    },
    truncation: facet(
      complete ? 'completed' : 'incomplete',
      !complete,
      'Unresolved required coverage is never a clean review.',
    ),
    rejectedCandidates,
    verificationRejections: 0,
    remediation: facet('completed', false, 'Validated findings carry deterministic guidance.'),
    fixVerification: facet(
      records.some((record) => record.findings.length > 0) ? 'unavailable' : 'not-applicable',
      false,
      'Independent fix verification is not enabled.',
    ),
    budgets: {
      maximumFindingsPerFile: 10,
      indexedContextBytes: spans.reduce((sum, span) => sum + Buffer.byteLength(span.content), 0),
      indexedContextSpans: spans.length,
    },
  };
}
export function reviewLimitations(coverage: PullRequestReviewCoverage): readonly ReviewLimitation[] {
  return [
    ...(coverage.files.omitted.length === 0
      ? []
      : [
          {
            code: 'required-files-omitted',
            required: true,
            message:
              coverage.files.omitted.length +
              (coverage.files.omitted.length === 1
                ? ' required file did not complete.'
                : ' required files did not complete.'),
          },
        ]),
    ...(coverage.rejectedCandidates === 0
      ? []
      : [
          {
            code: 'candidates-rejected',
            required: true,
            message: coverage.rejectedCandidates + ' candidates failed required validation.',
          },
        ]),
    {
      code: 'indexed-context-degraded',
      required: false,
      message:
        'Simple relative imports provide some related code. Dynamic and indirect dependencies may be missed. Check important callers manually.',
    },
    {
      code: 'changed-symbol-coverage-unavailable',
      required: false,
      message: 'Redline cannot confirm that every changed function or class was inspected.',
    },
    {
      code: 'independent-verification-not-run',
      required: false,
      message:
        'Independent finding and fix checks are unavailable. Confirm findings and test proposed fixes before use.',
    },
  ];
}
function decisionFinding(classification: FindingClassification): boolean {
  return classification !== 'defect';
}

/** Deterministic verdict policy. Model prose cannot choose the verdict. */
export function derivePullRequestVerdict(
  findings: readonly PullRequestFinding[],
  coverage: PullRequestReviewCoverage,
): PullRequestVerdict {
  const unresolved = findings.filter(
    (finding) => finding.verification.status !== 'confirmed' || finding.remediationStatus !== 'verified',
  );
  const blockers = unresolved.filter((finding) => !decisionFinding(finding.classification));
  if (blockers.length > 0) {
    return {
      status: 'blocked',
      reasons: blockers.map((finding) => `${finding.id}: unresolved ${finding.severity} ${finding.classification}`),
    };
  }
  const decisions = unresolved.filter((finding) => decisionFinding(finding.classification));
  if (decisions.length > 0) {
    return {
      status: 'human-decision-required',
      reasons: decisions.map((finding) => `${finding.id}: ${finding.classification} requires human judgment`),
    };
  }
  const requiredIncomplete = [
    coverage.files,
    ...coverage.contextSources,
    ...coverage.specialists,
    ...(coverage.verification === undefined ? [] : [coverage.verification]),
    ...(coverage.followUp === undefined ? [] : [coverage.followUp]),
    ...(coverage.publication === undefined ? [] : [coverage.publication]),
    ...coverage.inspections,
    coverage.changedSymbols,
    coverage.codeIntelligence,
    coverage.truncation,
  ].filter((item) => item.required && item.status !== 'completed' && item.status !== 'not-applicable');
  const invalidCandidates = coverage.rejectedCandidates - (coverage.verificationRejections ?? 0);
  if (requiredIncomplete.length > 0 || invalidCandidates > 0) {
    return {
      status: 'inconclusive',
      reasons: [
        ...requiredIncomplete.map((item) => item.reason),
        ...(invalidCandidates > 0 ? [`${invalidCandidates} candidates failed required validation`] : []),
      ],
    };
  }
  if (findings.length > 0) {
    return {
      status: 'mergeable-after-verified-fixes',
      reasons: ['All findings and their remediations are recorded as independently verified.'],
    };
  }
  return { status: 'mergeable', reasons: ['No validated findings remain and all required coverage completed.'] };
}
