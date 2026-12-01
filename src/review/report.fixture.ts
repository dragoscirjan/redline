import type { ReviewFinding } from './types.ts';

export function finding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    title: 'The retry drops the cancellation signal',
    dimensions: ['correctness', 'operational'],
    category: 'correctness',
    classification: 'defect',
    severity: 'high',
    confidence: 0.95,
    side: 'RIGHT',
    startLine: 3,
    endLine: 3,
    evidence: 'return retry(request);',
    supportingEvidence: [],
    graphReferences: [],
    impactPath: { status: 'unresolved', steps: [], limitation: 'Only the changed function is available.' },
    behavioralContract: 'Cancellation must reach each network request.',
    failureScenario: 'A cancelled operation retries its network request.',
    reachability: 'The retry branch runs after a transient failure.',
    rootCause: 'The retry does not receive the signal.',
    impact: 'The operation continues after cancellation.',
    blastRadius: 'Retried requests.',
    reversibility: 'reversible',
    assumptions: [],
    counterEvidence: [],
    uncertainty: 'The caller is not present in the supplied context.',
    fix: 'Forward the cancellation signal to the retry.',
    regressionTest: 'Cancel a request before its retry begins.',
    verification: { status: 'unverified', reason: 'Independent verification has not run.' },
    remediationStatus: 'guidance',
    ...overrides,
  };
}
