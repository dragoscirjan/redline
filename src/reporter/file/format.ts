import {
  readReviewProjection,
  type ReviewPresentation,
  type ValidatedReviewProjection,
} from '../../review/validated-report.ts';
import { boundedOutput, codeBlock, markdownText, quotedText } from '../text.ts';

type PresentationRecord = ReviewPresentation['records'][number];
type PresentationFinding = ReviewPresentation['findings'][number];

function impactMarkdown(record: PresentationRecord): string {
  const impact = record.impactAnalysis;
  if (impact === undefined) return 'Impact report: unavailable\n';
  return `Model-reported impact: ${impact.status}\n\n${markdownText(impact.summary)}\n\n${markdownText(impact.limitation)}\n\nSelected index query observed: ${impact.indexQueryObserved}\n`;
}
function findingMarkdown(finding: PresentationFinding): string {
  const lines = [
    `## ${finding.severity}: ${markdownText(finding.title)}`,
    '',
    `${markdownText(finding.triggerPath)}:${finding.startLine}-${finding.endLine} [${finding.side}]`,
    '',
    `Classification: ${finding.classification}. Verification: ${finding.verification.status}.`,
    '',
    markdownText(finding.impact),
    '',
    markdownText(finding.fix),
    '',
    '### Evidence',
    '',
    codeBlock(finding.evidence),
    '',
  ];
  if (finding.suggestion !== undefined)
    lines.push('### Proposed fix, not applied or test-verified', '', codeBlock(finding.suggestion, 'diff'), '');
  lines.push('### Fix prompt', '', quotedText(finding.fixPrompt), '');
  return lines.join('\n');
}

/** Render only. Core services retain source validation, credential redaction and filesystem ownership. */
export function formatFileReview(projection: ValidatedReviewProjection): string {
  const report = readReviewProjection(projection);
  const lines = [
    '# Local review',
    '',
    `Status: ${report.status}`,
    `Verdict: ${report.verdict.status}`,
    `Base: ${markdownText(report.identity.base)}`,
    `Head: ${markdownText(report.identity.head)}`,
    `Reviewed files: ${report.coverage.reviewedFiles}`,
    `Omitted files: ${report.coverage.omittedFiles}`,
    `Findings: ${report.findings.length}`,
    '',
    ...report.findings.map(findingMarkdown),
  ];
  for (const record of report.records)
    lines.push('## File impact: ' + markdownText(record.path), '', impactMarkdown(record), '');
  for (const excluded of report.coverage.excludedFiles)
    lines.push(`Excluded: ${markdownText(excluded.path)}. ${markdownText(excluded.reason)}`);
  for (const limitation of report.limitations) lines.push('- ' + markdownText(limitation.message));
  return boundedOutput(lines.join('\n') + '\n');
}

export function formatFileRecord(projection: ValidatedReviewProjection, fileId: string): string {
  const report = readReviewProjection(projection);
  const record = report.records.find((record) => record.fileId === fileId);
  if (record === undefined) throw new Error('Unknown presentation file');
  const lines = [
    '# ' + markdownText(record.path),
    '',
    `Outcome: ${record.outcome}`,
    '',
    impactMarkdown(record),
    '',
    ...report.findings.filter((finding) => finding.triggerFileId === fileId).map(findingMarkdown),
  ];
  return boundedOutput(lines.join('\n') + '\n');
}
