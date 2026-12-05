import { join } from 'node:path';
import stringWidth from 'string-width';
import { readReviewProjection, type ValidatedReviewProjection } from '../../review/validated-report.ts';
import { boundedOutput, terminalText } from '../text.ts';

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
  const colored = options.isTTY === true && options.color === true;
  const lines: string[] = [];
  const push = (value: string, style?: string) => {
    lines.push(colored && style !== undefined && value !== '' ? `\u001b[${style}m${value}\u001b[0m` : value);
  };
  const prefixed = (value: string, prefix: string, style?: string, pathBreaks = false) => {
    const first = stringWidth(prefix) < width ? prefix : '';
    const continuation = ' '.repeat(stringWidth(first));
    for (const [index, part] of wrap(value, width - stringWidth(first), pathBreaks).entries())
      push((index === 0 ? first : continuation) + part, style);
  };
  const line = (value = '', indent = 0, style?: string) =>
    prefixed(value, ' '.repeat(Math.min(indent, width - 1)), style);
  const section = (value: string) => {
    if (lines.length > 0 && lines.at(-1) !== '') line();
    line(value, 0, '1');
  };
  return {
    width,
    line,
    prefixed,
    path: (label: string, value: string) => prefixed(value, '  ' + label.padEnd(10), undefined, true),
    section,
    bullet: (value: string) => prefixed(value, width > 4 ? '  • ' : ''),
    render: () => boundedOutput(lines.join('\n') + '\n'),
  };
}

/** Static execution warning only. No configuration discovery, tool selection or reviewed text. */
export function formatLocalExecutionWarning(options: CliReviewOptions = {}): string {
  const output = terminal(options);
  output.line('WARNING  UNSANDBOXED local execution', 0, '1;33');
  output.line('Explicitly configured MCP tools can access files, networks and commands.', 2);
  output.line('Redline does not run reviewed builds or scripts itself.', 2);
  return output.render();
}

/** Final report only. The entrypoint selects capabilities and supplies already-redacted artifact paths. */
export function formatCliReview(projection: ValidatedReviewProjection, options: CliReviewOptions = {}): string {
  const report = readReviewProjection(projection);
  const output = terminal(options);
  const { line, section } = output;
  const statusColor =
    report.status === 'failed' || report.verdict.status === 'blocked'
      ? '31'
      : report.status !== 'completed' || report.verdict.status !== 'mergeable'
        ? '33'
        : '32';
  line(`REDLINE  ${report.status.toUpperCase()}`, 0, `1;${statusColor}`);
  line('─'.repeat(Math.min(60, output.width)), 0, '2');
  const metrics = [
    `Reviewed  ${report.coverage.reviewedFiles} / ${report.records.length}`,
    `Omitted  ${report.coverage.omittedFiles}`,
    `Findings  ${report.findings.length}`,
    ...(report.coverage.excludedFiles.length === 0 ? [] : [`Excluded  ${report.coverage.excludedFiles.length}`]),
  ];
  if (stringWidth(metrics.join('   ')) <= output.width) line(metrics.join('   '));
  else for (const metric of metrics) line(metric);
  const verdict = report.verdict.status.slice(0, 1).toUpperCase() + report.verdict.status.slice(1);
  line('Verdict   ' + verdict, 0, statusColor);
  if (report.status !== 'completed') {
    line();
    line(
      report.findings.length === 0
        ? 'Review did not complete. Zero findings is not a clean result.'
        : 'Results are partial.',
      0,
      '33',
    );
  }

  const block = (value: string) => {
    const parts = value.split('\n');
    for (const part of parts.slice(0, 20)) line(part.replaceAll('\t', '    '), 4);
    if (parts.length > 20) line('Truncated after 20 lines; full text is in the reports.', 4, '2');
  };
  if (report.findings.length > 0) section('Findings');
  for (const record of report.records) {
    const findings = report.findings.filter((finding) => finding.triggerFileId === record.fileId);
    if (findings.length === 0) continue;
    line(record.path, 2, '1');
    for (const finding of findings) {
      line(
        `${finding.severity.toUpperCase()}  ${finding.title}`,
        2,
        finding.severity === 'critical' || finding.severity === 'high' ? '31' : '33',
      );
      line(
        `${finding.startLine}-${finding.endLine} [${finding.side}] · ${finding.classification} · ${Math.round(finding.confidence * 100)}% model confidence`,
        4,
        '2',
      );
      line('Impact: ' + finding.impact, 4);
      if (finding.uncertainty !== '') line('Uncertainty: ' + finding.uncertainty, 4);
      line('Validated evidence', 4, '1');
      block(finding.evidence);
      line(`Verification: ${finding.verification.status}. ${finding.verification.reason}`, 4);
      line('Fix: ' + finding.fix, 4);
      line('Regression test: ' + finding.regressionTest, 4);
      if (finding.suggestion === undefined) line('Proposed fix: none supplied.', 4);
      else {
        line('Proposed fix, not applied or test-verified', 4, '1');
        block(finding.suggestion);
      }
      line();
    }
  }

  const omitted = report.records.filter((record) => record.outcome === 'omitted');
  if (omitted.length > 0) {
    section('Omitted files');
    for (const record of omitted) line(record.path, 2);
  }
  if (report.coverage.excludedFiles.length > 0) {
    section('Excluded files');
    for (const excluded of report.coverage.excludedFiles) line(`${excluded.path}: ${excluded.reason}`, 2);
  }
  if (options.verbose === true) {
    section('Model-reported context');
    for (const record of report.records) {
      line(`${record.outcome.toUpperCase()}  ${record.path}`, 2, '1');
      const impact = record.impactAnalysis;
      line('Model-reported impact: ' + (impact?.status ?? 'unavailable'), 4, '2');
      if (impact !== undefined) {
        line(impact.summary, 4);
        if (impact.limitation !== '') line('Limitation: ' + impact.limitation, 4);
        line(`Selected index query observed: ${impact.indexQueryObserved}`, 4, '2');
      }
      line();
    }
  }
  if (report.limitations.length > 0) {
    section('Limitations');
    for (const limitation of report.limitations) output.bullet(limitation.message);
  }
  if (options.verbose !== true && report.records.length > 0) {
    line();
    line('Full model context is in the Markdown report; use --verbose to show it here.', 0, '2');
  }
  if (options.artifacts !== undefined) {
    section('Reports');
    output.path('Markdown', join(options.artifacts.directory, 'reviews', 'review.md'));
    output.path('JSON', join(options.artifacts.directory, 'reviews', 'review.json'));
    const digest = options.artifacts.provenanceSha256;
    if (digest !== undefined) {
      const prefix = '  Provenance SHA-256: ';
      if (stringWidth(prefix + digest) <= output.width) output.prefixed(digest, prefix, '2');
      else {
        line('Provenance SHA-256:', 2, '2');
        line(digest, 2, '2');
      }
    }
  }
  return output.render();
}
