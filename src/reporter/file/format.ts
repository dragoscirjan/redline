import { Effect } from 'effect';
import {
  readReviewProjection,
  type ReviewPresentation,
  type ValidatedReviewProjection,
} from '../../review/validated-report.ts';
import {
  attemptExplanation,
  budgetSummary,
  omissionProgress,
  omissionReason,
  selectionSummary,
} from '../diagnostics.ts';
import { boundedOutput, codeBlock, markdownText, quotedText, rejectionText, toolFailureText } from '../text.ts';

type PresentationRecord = ReviewPresentation['records'][number];
type PresentationFinding = ReviewPresentation['findings'][number];

function impactMarkdown(record: PresentationRecord): string {
  const impact = record.impactAnalysis;
  if (impact === undefined) return 'No model-reported impact details were supplied.';
  const lines = [
    `**Model-reported impact:** ${markdownText(impact.status)}`,
    '',
    `**Selected index query observed:** ${impact.indexQueryObserved}`,
    '',
    '**Summary**',
    '',
    markdownText(impact.summary),
  ];
  if (impact.limitation !== '') lines.push('', '**Model-reported limitation**', '', markdownText(impact.limitation));
  return lines.join('\n');
}

function attemptMarkdown(record: PresentationRecord): string {
  return record.attempts
    .map((attempt) => {
      const explanation = attemptExplanation(attempt);
      return `- Attempt ${attempt.number}: ${markdownText(attempt.failure === undefined ? attempt.outcome : `${attempt.failure.stage}/${attempt.failure.code}${attempt.failure.httpStatus === undefined ? '' : ` HTTP ${attempt.failure.httpStatus}`}`)}. Timeout ${attempt.timeoutMs ?? 'unavailable'} ms; elapsed ${attempt.elapsedMs === null ? 'unavailable' : Math.round(attempt.elapsedMs)} ms; output tokens ${attempt.usage?.outputTokens ?? 'unavailable'}; finish ${markdownText(attempt.nativeFinish ?? 'unavailable')}.${explanation === undefined ? '' : ` ${markdownText(explanation)}`}${attempt.kind === 'correction' ? ' Continued the same conversation for correction.' : ''}${attempt.failure?.tool === undefined ? '' : ` ${markdownText(toolFailureText(attempt.failure.tool))}`}${(attempt.failure?.rejections ?? (attempt.failure?.rejection === undefined ? [] : [attempt.failure.rejection])).map((rejection) => ` ${markdownText(rejectionText(rejection))}.`).join('')}`;
    })
    .join('\n');
}

function findingMarkdown(finding: PresentationFinding): string {
  const lines = [
    `### ${finding.severity.toUpperCase()}: ${markdownText(finding.title)}`,
    '',
    `${markdownText(finding.triggerPath)}:${finding.startLine}-${finding.endLine} [${finding.side}]`,
    '',
    `**Classification:** ${finding.classification} · **Verification:** ${finding.verification.status}`,
    '',
    '**Impact**',
    '',
    markdownText(finding.impact),
    '',
    '**Fix guidance**',
    '',
    markdownText(finding.fix),
    '',
    '#### Evidence',
    '',
    codeBlock(finding.evidence),
    '',
  ];
  if (finding.suggestion !== undefined)
    lines.push('#### Proposed fix, not applied or test-verified', '', codeBlock(finding.suggestion, 'diff'), '');
  lines.push('#### Fix prompt', '', quotedText(finding.fixPrompt), '');
  return lines.join('\n');
}

/** Render only. Core retains source validation, credential redaction and filesystem ownership. */
/** Render only. Core retains source validation, credential redaction and filesystem ownership. */
export const formatFileReview = Effect.fnUntraced(function* (
  projection: ValidatedReviewProjection,
): Effect.fn.Return<string, Error> {
  const report = yield* readReviewProjection(projection);
  const progress = omissionProgress(report);
  const selection = selectionSummary(report);
  const lines = [
    '# Redline review',
    '',
    `> **${report.status.toUpperCase()}** · Verdict: **${report.verdict.status}**`,
    ...(report.status === 'completed'
      ? []
      : [
          '>',
          report.findings.length === 0
            ? '> Review did not complete. Zero findings is not a clean result.'
            : '> Results are partial.',
        ]),
    '',
    '| Reviewed | Omitted | Excluded | Findings |',
    '| ---: | ---: | ---: | ---: |',
    `| ${report.coverage.reviewedFiles} / ${report.records.length} | ${report.coverage.omittedFiles} | ${report.coverage.excludedFiles.length} | ${report.findings.length} |`,
    '',
    `**Base:** ${markdownText(report.identity.base)}`,
    '',
    `**Head:** ${markdownText(report.identity.head)}`,
    '',
    ...(progress === undefined ? [] : [progress, '']),
    ...(selection === undefined ? [] : [markdownText(selection), '']),
    '## Budgets',
    '',
    ...budgetSummary(report).map((detail) => '- ' + markdownText(detail)),
    '',
    '## Findings',
    '',
    ...(report.findings.length === 0
      ? ['No validated findings were reported.', '']
      : report.findings.map(findingMarkdown)),
    '## Files',
    '',
    '| File | Result | Model-reported impact | Reason |',
    '| --- | --- | --- | --- |',
  ];
  for (const record of report.records)
    lines.push(
      `| ${markdownText(record.path)} | ${record.outcome === 'omitted' ? '**omitted**' : record.outcome} | ${markdownText(record.impactAnalysis?.status ?? 'unavailable')} | ${record.outcome === 'omitted' ? markdownText(omissionReason(record)) : ''} |`,
    );
  if (report.coverage.excludedFiles.length > 0) {
    lines.push('', '## Excluded files', '');
    for (const excluded of report.coverage.excludedFiles)
      lines.push(`- ${markdownText(excluded.path)}: ${markdownText(excluded.reason)}`);
  }
  if (report.limitations.length > 0) {
    lines.push('', '## Limitations', '');
    for (const required of [true, false]) {
      const limitations = report.limitations.filter((item) => item.required === required);
      if (limitations.length === 0) continue;
      lines.push(required ? '### Incomplete work' : '### Coverage limits, not stopping errors', '');
      for (const limitation of limitations) lines.push('- ' + markdownText(limitation.message));
      lines.push('');
    }
  }
  if (report.records.length > 0) {
    lines.push(
      '',
      '## Model-reported context',
      '',
      '<details>',
      `<summary>Show model-reported context for ${report.records.length} ${report.records.length === 1 ? 'file' : 'files'}</summary>`,
      '',
    );
    for (const record of report.records)
      lines.push(
        `### ${markdownText(record.path)}`,
        '',
        `**Result:** ${record.outcome}`,
        '',
        impactMarkdown(record),
        '',
        attemptMarkdown(record),
        '',
      );
    lines.push('</details>', '');
  }
  return yield* boundedOutput(lines.join('\n') + '\n');
});

export const formatFileRecord = Effect.fnUntraced(function* (
  projection: ValidatedReviewProjection,
  fileId: string,
): Effect.fn.Return<string, Error> {
  const report = yield* readReviewProjection(projection);
  const record = report.records.find((record) => record.fileId === fileId);
  if (record === undefined) return yield* Effect.fail(new Error('Unknown presentation file'));
  const findings = report.findings.filter((finding) => finding.triggerFileId === fileId);
  const lines = [
    '# ' + markdownText(record.path),
    '',
    `> **${record.outcome.toUpperCase()}**`,
    '',
    '## Findings',
    '',
    ...(findings.length === 0 ? ['No validated findings were reported.', ''] : findings.map(findingMarkdown)),
    '## Model-reported context',
    '',
    impactMarkdown(record),
    '',
    '## Attempts',
    '',
    attemptMarkdown(record),
  ];
  return yield* boundedOutput(lines.join('\n') + '\n');
});
