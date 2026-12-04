import stringWidth from 'string-width';
import { readReviewProjection, type ValidatedReviewProjection } from '../../review/validated-report.ts';
import { boundedOutput, terminalText } from '../text.ts';

export interface CliReviewOptions {
  readonly isTTY?: boolean;
  readonly color?: boolean;
  readonly columns?: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Wrap whole graphemes by display cells, not UTF-16 length or code-point count. */
function wrap(value: string, width: number): string[] {
  const parts = Array.from(segmenter.segment(terminalText(value)), ({ segment }) => ({
    text: segment,
    cells: stringWidth(segment),
  }));
  const lines: string[] = [];
  let start = 0;
  while (start < parts.length) {
    let end = start;
    let cells = 0;
    let space = -1;
    while (end < parts.length) {
      const part = parts[end];
      if (part === undefined || cells + part.cells > width) break;
      if (part.text === ' ') space = end;
      cells += part.cells;
      end++;
    }
    if (end === start) {
      // A two-cell glyph cannot fit a one-cell terminal. Keep its full text in the artifacts.
      lines.push('?');
      start++;
      continue;
    }
    if (end < parts.length && space > start) end = space;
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

/** Final report only. The entrypoint selects terminal capabilities and owns command errors. */
export function formatCliReview(projection: ValidatedReviewProjection, options: CliReviewOptions = {}): string {
  const report = readReviewProjection(projection);
  const columns = options.columns ?? 88;
  const width = Number.isFinite(columns) ? Math.max(1, Math.min(240, Math.floor(columns) - 1)) : 87;
  const lines: string[] = [];
  const line = (value: string) => lines.push(...wrap(value, width));
  const block = (value: string) => {
    const parts = value.split('\n');
    for (const part of parts.slice(0, 20)) line('    ' + part.replaceAll('\t', '    '));
    if (parts.length > 20) line('    Truncated; full text is in the artifacts.');
  };
  line(`Review ${report.status}.`);
  line(
    `Coverage: ${report.coverage.reviewedFiles}/${report.records.length} required files reviewed; ${report.coverage.omittedFiles} omitted; ${report.coverage.excludedFiles.length} excluded.`,
  );
  line(`Findings: ${report.findings.length}`);
  line(`Verdict: ${report.verdict.status}`);
  line('');
  line('Context');
  for (const record of report.records) {
    const impact = record.impactAnalysis;
    line(`${record.path}: ${record.outcome}. Model-reported impact: ${impact?.status ?? 'unavailable'}.`);
    if (impact !== undefined) {
      line(impact.summary);
      if (impact.limitation !== '') line(impact.limitation);
      line(`Selected index query observed: ${impact.indexQueryObserved}.`);
    }
  }
  for (const excluded of report.coverage.excludedFiles) line(`Excluded: ${excluded.path}. ${excluded.reason}`);
  if (report.findings.length > 0) {
    line('');
    line('Findings');
  }
  for (const record of report.records) {
    const findings = report.findings.filter((finding) => finding.triggerFileId === record.fileId);
    if (findings.length === 0) continue;
    line(record.path);
    for (const finding of findings) {
      line(
        `  ${finding.severity.toUpperCase()} ${finding.classification}, ${finding.startLine}-${finding.endLine} [${finding.side}], ${Math.round(finding.confidence * 100)}% model confidence`,
      );
      line('  ' + finding.title);
      line('  Impact: ' + finding.impact);
      if (finding.uncertainty !== '') line('  Uncertainty: ' + finding.uncertainty);
      line('  Validated evidence:');
      block(finding.evidence);
      line(`  Verification: ${finding.verification.status}. ${finding.verification.reason}`);
      line('  Fix: ' + finding.fix);
      line('  Regression test: ' + finding.regressionTest);
      if (finding.suggestion === undefined) line('  Proposed fix: none supplied.');
      else {
        line('  Proposed fix, not applied or test-verified:');
        block(finding.suggestion);
      }
      line('');
    }
  }
  if (report.limitations.length > 0) {
    line('Limitations');
    for (const limitation of report.limitations) line(limitation.message);
  }
  if (options.isTTY === true && options.color === true) {
    const color = report.status !== 'completed' ? '33' : report.findings.length > 0 ? '31' : '32';
    lines[0] = `\u001b[${color}m${lines[0]}\u001b[0m`;
  }
  return boundedOutput(lines.join('\n') + '\n');
}
