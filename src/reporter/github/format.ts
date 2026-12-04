import {
  readReviewProjection,
  type ReviewPresentation,
  type ValidatedReviewProjection,
} from '../../review/validated-report.ts';
import { boundedOutput, codeBlock, codeText, markdownText, quotedText } from '../text.ts';

/** Supplied by a trusted caller. Formatting does not authorize publication or establish forge provenance. */
export interface GitHubReviewScope {
  readonly repository: string;
  readonly pullRequest: number;
  readonly head: string;
}
function scoped(projection: ValidatedReviewProjection, scope: GitHubReviewScope): ReviewPresentation {
  const report = readReviewProjection(projection);
  if (
    !/^[\w.-]+\/[\w.-]+$/u.test(scope.repository) ||
    !Number.isSafeInteger(scope.pullRequest) ||
    scope.pullRequest < 1 ||
    !/^[a-f\d]{40}(?:[a-f\d]{24})?$/u.test(scope.head) ||
    scope.head !== report.identity.head
  )
    throw new Error('Invalid GitHub presentation scope');
  return report;
}

/** The headings, v2 summary marker and v1 file/finding markers retain the existing presentation contract. */
export function formatGitHubReview(projection: ValidatedReviewProjection, scope: GitHubReviewScope): string {
  const report = scoped(projection, scope);
  const lines = [
    '## Redline pull request review',
    '',
    `Status: ${report.status}`,
    `Verdict: ${report.verdict.status}`,
    `Reviewed files: ${report.coverage.reviewedFiles}`,
    `Omitted files: ${report.coverage.omittedFiles}`,
    `Findings: ${report.findings.length}`,
    '',
  ];
  for (const record of report.records)
    lines.push(`- ${markdownText(record.path)}: ${record.outcome}, ${record.findings.length} findings.`);
  for (const excluded of report.coverage.excludedFiles)
    lines.push(`- Excluded ${markdownText(excluded.path)}: ${markdownText(excluded.reason)}`);
  for (const group of report.synthesis.groups) {
    lines.push('', `### ${markdownText(group.rootCause)}`);
    for (const trigger of group.triggers)
      lines.push(`- ${markdownText(trigger.path)}:${trigger.startLine}-${trigger.endLine} [${trigger.side}]`);
  }
  for (const decision of report.synthesis.decisions)
    if (decision.status !== 'publish') lines.push(`- ${decision.status}: ${markdownText(decision.reason)}`);
  for (const limitation of report.limitations) lines.push('- ' + markdownText(limitation.message));
  lines.push(
    '',
    `<!-- redline:summary:v2 repository=${encodeURIComponent(scope.repository)} pr=${scope.pullRequest} -->`,
  );
  return boundedOutput(lines.join('\n') + '\n');
}

export function formatGitHubFile(
  projection: ValidatedReviewProjection,
  scope: GitHubReviewScope,
  fileId: string,
): string {
  const record = scoped(projection, scope).records.find((record) => record.fileId === fileId);
  if (record === undefined) throw new Error('Unknown presentation file');
  return boundedOutput(
    [
      '## Redline review: ' + markdownText(record.path),
      '',
      `File id: ${record.fileId}`,
      `Outcome: ${record.outcome}`,
      `Findings: ${record.findings.length}`,
      '',
      `<!-- redline:file:v1 file=${record.fileId} head=${scope.head} -->`,
      '',
    ].join('\n'),
  );
}

/** Suggestions and adaptive fences are adapted from the existing GitHub renderer, without its publisher. */
export function formatGitHubFinding(
  projection: ValidatedReviewProjection,
  scope: GitHubReviewScope,
  findingId: string,
): string {
  const finding = scoped(projection, scope).findings.find((finding) => finding.id === findingId);
  if (finding === undefined) throw new Error('Unknown presentation finding');
  const lines = [
    '### ' + markdownText(finding.title),
    '',
    `${markdownText(finding.triggerPath)}:${finding.startLine}-${finding.endLine} [${finding.side}]`,
    '',
    `Classification: ${finding.severity} ${finding.classification}. Confidence: ${finding.confidence}.`,
    `Verification: ${finding.verification.status}. ${markdownText(finding.verification.reason)}`,
    '',
    markdownText(finding.behavioralContract),
    '',
    markdownText(finding.failureScenario),
    '',
    markdownText(finding.rootCause),
    '',
    markdownText(finding.impact),
    '',
    'Evidence:',
    '',
    codeBlock(finding.evidence),
    '',
    'Fix: ' + markdownText(finding.fix),
    '',
    'Regression test: ' + markdownText(finding.regressionTest),
    '',
  ];
  if (finding.suggestion !== undefined) {
    const replacement = finding.suggestion
      .split('\n')
      .filter((line) => line.startsWith('+'))
      .map((line) => line.slice(1));
    const text = replacement.join('\n');
    // GitHub cannot apply suggestions to removed lines or sanitized replacement bytes.
    if (finding.side === 'RIGHT' && replacement.length > 0 && codeText(text) === text)
      lines.push('Suggested change, not test-verified:', '', codeBlock(text, 'suggestion'), '');
    else lines.push('Proposed diff, apply manually:', '', codeBlock(finding.suggestion, 'diff'), '');
  }
  lines.push(
    'Fix prompt for a coding agent:',
    '',
    quotedText(finding.fixPrompt),
    '',
    `<!-- redline:finding:v1 id=${finding.id} head=${scope.head} -->`,
  );
  return boundedOutput(lines.join('\n') + '\n');
}
