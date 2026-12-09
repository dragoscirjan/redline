import { join } from 'node:path';
import { Chalk } from 'chalk';
import stringWidth from 'string-width';
import { readReviewProjection, type ValidatedReviewProjection } from '../../review/validated-report.ts';
import { boundedOutput, rejectionText, terminalText, toolFailureText } from '../text.ts';

export interface CliReviewOptions {
  readonly isTTY?: boolean;
  readonly color?: boolean;
  readonly columns?: number;
  readonly verbose?: boolean;
  readonly artifacts?: {
    readonly directory: string;
    readonly provenanceSha256?: string;
  };
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const omissionReasons: ReadonlyMap<string, string> = new Map([
  ['budget-model-calls', 'Model-call budget exhausted.'],
  ['budget-tool-calls', 'Tool-call budget exhausted.'],
  ['budget-output-tokens', 'Output-token budget exhausted.'],
  ['budget-request-bytes', 'Request-byte budget exhausted.'],
  ['budget-response-bytes', 'Response-byte budget exhausted.'],
  ['budget-conversation-bytes', 'Conversation-byte budget exhausted.'],
  ['budget-deadline', 'Run deadline exhausted.'],
  ['budget-cancelled', 'Review work was cancelled.'],
  ['review-attempt-failed', 'Review attempt failed. No more specific diagnostic was recorded.'],
  ['model-timeout', 'A model request exceeded its configured timeout.'],
  ['conversation-tool', 'A model-requested tool call failed. This report did not record its underlying cause.'],
  ['conversation-tool-timeout', 'A model-requested tool call exceeded its configured timeout.'],
  ['conversation-tool-result-bytes', 'A model-requested tool result exceeded its byte limit.'],
  ['model-incomplete', 'The model response did not complete. A length finish indicates truncation.'],
  ['model-output-schema', 'The model output failed the required document schema.'],
  ['model-provider', 'The provider rejected the request. See verbose attempt diagnostics.'],
  ['model-credential-exposure', 'The credential guard rejected unsafe model data.'],
  ['source-unavailable', 'Required captured source is unavailable.'],
  ['capture-source-missing', 'Required captured source is missing.'],
  ['capture-changed', 'Captured source changed during review.'],
  ['candidate-rejected', 'Candidate validation remains unresolved.'],
  ['candidate-schema-invalid', 'Candidate fields failed the required schema.'],
]);

/** Wrap whole graphemes by display cells, not UTF-16 length or code-point count. */
function wrap(value: string, width: number, pathBreaks = false): string[] {
  const parts = Array.from(segmenter.segment(terminalText(value)), ({ segment }) => ({
    text: segment,
    cells: stringWidth(segment),
  }));
  const lines: string[] = [];
  let start = 0;
  while (start < parts.length) {
    let end = start;
    let cells = 0;
    let boundary = -1;
    while (end < parts.length) {
      const part = parts[end];
      if (part === undefined || cells + part.cells > width) break;
      if (part.text === ' ') boundary = end;
      else if (pathBreaks && (part.text === '/' || part.text === '\\')) boundary = end + 1;
      cells += part.cells;
      end++;
    }
    if (end === start) {
      // A two-cell glyph cannot fit a one-cell terminal. Artifacts retain its full text.
      lines.push('?');
      start++;
      continue;
    }
    if (end < parts.length && boundary > start) end = boundary;
    lines.push(
      parts
        .slice(start, end)
        .map((part) => part.text)
        .join(''),
    );
    start = end;
    while (parts[start]?.text === ' ') start++;
  }
  return lines.length === 0 ? [''] : lines;
}

function terminal(options: CliReviewOptions) {
  const columns = options.columns ?? 88;
  const width = Number.isFinite(columns) ? Math.max(1, Math.min(240, Math.floor(columns) - 1)) : 87;
  const colors = new Chalk({ level: options.isTTY === true && options.color === true ? 1 : 0 });
  const styles = {
    heading: colors.bold.cyan,
    emphasis: colors.bold,
    muted: colors.dim,
    info: colors.cyan,
    success: colors.green,
    warning: colors.yellow,
    danger: colors.red,
    successBadge: colors.bgGreen.black.bold,
    warningBadge: colors.bgYellow.black.bold,
    dangerBadge: colors.bgRed.white.bold,
  };
  type Style = keyof typeof styles;
  const lines: string[] = [];
  const push = (value: string, style?: Style) => {
    lines.push(style !== undefined && value !== '' ? styles[style](value) : value);
  };
  const prefixed = (value: string, prefix: string, style?: Style, pathBreaks = false) => {
    const first = stringWidth(prefix) < width ? prefix : '';
    const continuation = ' '.repeat(stringWidth(first));
    for (const [index, part] of wrap(value, width - stringWidth(first), pathBreaks).entries())
      push((index === 0 ? first : continuation) + part, style);
  };
  const line = (value = '', indent = 0, style?: Style) =>
    prefixed(value, ' '.repeat(Math.min(indent, width - 1)), style);
  const section = (value: string) => {
    if (lines.length > 0 && lines.at(-1) !== '') line();
    line(value, 0, 'heading');
  };
  return {
    width,
    line,
    prefixed,
    path: (label: string, value: string) => prefixed(value, '  ' + label.padEnd(10), 'info', true),
    section,
    bullet: (value: string) => prefixed(value, width > 4 ? '  • ' : '', 'warning'),
    render: () => boundedOutput(lines.join('\n') + '\n'),
  };
}

/** Static execution warning only. No configuration discovery, tool selection or reviewed text. */
export function formatLocalExecutionWarning(options: CliReviewOptions = {}): string {
  const output = terminal(options);
  output.line('WARNING  UNSANDBOXED local execution', 0, 'warningBadge');
  output.line('Explicitly configured MCP tools can access files, networks and commands.', 2);
  output.line('Redline does not run reviewed builds or scripts itself.', 2);
  return output.render();
}

/** Final report only. The entrypoint selects capabilities and supplies already-redacted artifact paths. */
export function formatCliReview(projection: ValidatedReviewProjection, options: CliReviewOptions = {}): string {
  const report = readReviewProjection(projection);
  const output = terminal(options);
  const { line, section } = output;
  const statusTone =
    report.status === 'failed' || report.verdict.status === 'blocked'
      ? 'danger'
      : report.status !== 'completed' || report.verdict.status !== 'mergeable'
        ? 'warning'
        : 'success';
  const badges = { danger: 'dangerBadge', warning: 'warningBadge', success: 'successBadge' } as const;
  line(`REDLINE  ${report.status.toUpperCase()}`, 0, badges[statusTone]);
  line('─'.repeat(Math.min(60, output.width)), 0, 'muted');
  const metrics = [
    `Reviewed  ${report.coverage.reviewedFiles} / ${report.records.length}`,
    `Omitted  ${report.coverage.omittedFiles}`,
    `Findings  ${report.findings.length}`,
    ...(report.coverage.excludedFiles.length === 0 ? [] : [`Excluded  ${report.coverage.excludedFiles.length}`]),
  ];
  if (stringWidth(metrics.join('   ')) <= output.width) line(metrics.join('   '), 0, 'info');
  else for (const metric of metrics) line(metric, 0, 'info');
  const verdict = report.verdict.status.slice(0, 1).toUpperCase() + report.verdict.status.slice(1);
  line('Verdict   ' + verdict, 0, statusTone);
  if (report.status !== 'completed') {
    line();
    line(
      report.findings.length === 0
        ? 'Review did not complete. Zero findings is not a clean result.'
        : 'Results are partial.',
      0,
      'warning',
    );
  }

  const block = (value: string, diff = false) => {
    const parts = value.split('\n');
    for (const part of parts.slice(0, 20)) {
      const style = !diff
        ? undefined
        : part.startsWith('+')
          ? 'success'
          : part.startsWith('-')
            ? 'danger'
            : part.startsWith('@@')
              ? 'info'
              : undefined;
      line(part.replaceAll('\t', '    '), 4, style);
    }
    if (parts.length > 20) line('Truncated after 20 lines; full text is in the reports.', 4, 'muted');
  };
  if (report.findings.length > 0) section('Findings');
  for (const record of report.records) {
    const findings = report.findings.filter((finding) => finding.triggerFileId === record.fileId);
    if (findings.length === 0) continue;
    line(record.path, 2, 'emphasis');
    for (const finding of findings) {
      line(
        `${finding.severity.toUpperCase()}  ${finding.title}`,
        2,
        finding.severity === 'critical' || finding.severity === 'high' ? 'danger' : 'warning',
      );
      line(
        `${finding.startLine}-${finding.endLine} [${finding.side}] · ${finding.classification} · ${Math.round(finding.confidence * 100)}% model confidence`,
        4,
        'muted',
      );
      line('Impact: ' + finding.impact, 4);
      if (finding.uncertainty !== '') line('Uncertainty: ' + finding.uncertainty, 4);
      line('Validated evidence', 4, 'emphasis');
      block(finding.evidence);
      line(`Verification: ${finding.verification.status}. ${finding.verification.reason}`, 4);
      line('Fix: ' + finding.fix, 4);
      line('Regression test: ' + finding.regressionTest, 4);
      if (finding.suggestion === undefined) line('Proposed fix: none supplied.', 4);
      else {
        line('Proposed fix, not applied or test-verified', 4, 'emphasis');
        block(finding.suggestion, true);
      }
      line();
    }
  }

  const omissionReason = (record: (typeof report.records)[number]) => {
    const failure = record.attempts.at(-1)?.failure;
    if (failure?.tool !== undefined && record.reason === failure.code) return toolFailureText(failure.tool);
    if (failure?.code === 'model-output-schema' && record.reason === failure.code) {
      const issues = failure.rejections ?? (failure.rejection === undefined ? [] : [failure.rejection]);
      const missing = issues.flatMap((issue) =>
        issue.missingProperty === undefined ? [] : [`${issue.path ?? ''}/${issue.missingProperty}`],
      );
      if (missing.length > 0) return `Model response omitted required fields: ${missing.join(', ')}.`;
      if (issues[0] !== undefined) return `Model response failed schema validation. ${rejectionText(issues[0])}.`;
    }
    const reason = terminalText(record.reason ?? '').trim() || 'No omission reason was recorded.';
    return omissionReasons.get(reason) ?? reason;
  };
  const omitted = report.records.filter((record) => record.outcome === 'omitted');
  if (options.verbose === true && omitted.length > 0) {
    section('Omitted files');
    for (const record of omitted) {
      line(record.path, 2, 'warning');
      line('Reason: ' + omissionReason(record), 4, 'warning');
    }
  }
  if (options.verbose === true && report.coverage.excludedFiles.length > 0) {
    section('Excluded files');
    for (const excluded of report.coverage.excludedFiles) line(`${excluded.path}: ${excluded.reason}`, 2);
  }
  if (options.verbose === true) {
    section('Model-reported context');
    for (const record of report.records) {
      line(`${record.outcome.toUpperCase()}  ${record.path}`, 2, 'emphasis');
      for (const attempt of record.attempts) {
        line(
          `Attempt ${attempt.number}: ${attempt.failure === undefined ? attempt.outcome : `${attempt.failure.stage}/${attempt.failure.code}${attempt.failure.httpStatus === undefined ? '' : ` HTTP ${attempt.failure.httpStatus}`}`}`,
          4,
        );
        if (attempt.kind === 'correction') line('Continued the same conversation for correction.', 4, 'muted');
        if (attempt.failure?.tool !== undefined) line(toolFailureText(attempt.failure.tool), 4, 'muted');
        for (const rejection of attempt.failure?.rejections ??
          (attempt.failure?.rejection === undefined ? [] : [attempt.failure.rejection]))
          line(rejectionText(rejection), 4, 'muted');
        line(
          `Timeout ${attempt.timeoutMs ?? 'unavailable'} ms; elapsed ${attempt.elapsedMs === null ? 'unavailable' : Math.round(attempt.elapsedMs)} ms; output tokens ${attempt.usage?.outputTokens ?? 'unavailable'}; finish ${attempt.nativeFinish ?? 'unavailable'}.`,
          4,
          'muted',
        );
      }
      const impact = record.impactAnalysis;
      line('Model-reported impact: ' + (impact?.status ?? 'unavailable'), 4, 'muted');
      if (impact !== undefined) {
        line(impact.summary, 4);
        if (impact.limitation !== '') line('Limitation: ' + impact.limitation, 4);
        line(`Selected index query observed: ${impact.indexQueryObserved}`, 4, 'muted');
      }
      line();
    }
  }
  const groupedReasons = (reasons: readonly string[], noun: string) => {
    const groups = new Map<string, number>();
    for (const value of reasons) {
      const reason = terminalText(value).trim() || 'No specific reason was recorded.';
      groups.set(reason, (groups.get(reason) ?? 0) + 1);
    }
    const sorted = [...groups].sort((a, b) => b[1] - a[1]);
    for (const [reason, count] of sorted.slice(0, 8))
      output.prefixed(reason, `    ${count} ${noun}${count === 1 ? '' : 's'}: `, 'warning');
    if (sorted.length > 8) line(`${sorted.length - 8} more reason groups are in the reports.`, 4, 'muted');
  };
  if (report.limitations.length > 0) {
    section('Limitations');
    for (const limitation of report.limitations) {
      output.bullet(limitation.message);
      if (limitation.code === 'required-files-omitted') groupedReasons(omitted.map(omissionReason), 'file');
      else if (limitation.code === 'candidates-rejected')
        groupedReasons(
          report.records.flatMap((record) => record.rejectedCandidates.map((candidate) => candidate.reason)),
          'candidate',
        );
      else if (limitation.code === 'changed-symbol-coverage-unavailable')
        line(report.coverage.changedSymbols.reason, 4, 'muted');
      else if (limitation.code === 'independent-verification-not-run') {
        const reasons = [report.coverage.verification?.reason, report.coverage.fixVerification.reason];
        for (const reason of new Set(reasons)) if (reason !== undefined) line(reason, 4, 'muted');
      }
    }
  }
  if (options.verbose !== true && report.records.length > 0) {
    line();
    line('Full model context is in the Markdown report; use --verbose to show it here.', 0, 'muted');
  }
  if (options.artifacts !== undefined) {
    section('Reports');
    output.path('Markdown', join(options.artifacts.directory, 'reviews', 'review.md'));
    output.path('JSON', join(options.artifacts.directory, 'reviews', 'review.json'));
    const digest = options.artifacts.provenanceSha256;
    if (digest !== undefined) {
      const prefix = '  Provenance SHA-256: ';
      if (stringWidth(prefix + digest) <= output.width) output.prefixed(digest, prefix, 'muted');
      else {
        line('Provenance SHA-256:', 2, 'muted');
        line(digest, 2, 'muted');
      }
    }
  }
  return output.render();
}
