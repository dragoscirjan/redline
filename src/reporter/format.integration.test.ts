import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { parseReviewDocument } from '../review/document.ts';
import { finding } from '../review/report.fixture.ts';
import {
  readReviewProjection as readReviewProjectionEffect,
  validateReviewForPresentation,
} from '../review/validated-report.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import { formatCliReview as formatCliReviewEffect, formatLocalExecutionWarning } from './cli/format.ts';
import {
  formatFileRecord as formatFileRecordEffect,
  formatFileReview as formatFileReviewEffect,
} from './file/format.ts';
import {
  formatGitHubFinding as formatGitHubFindingEffect,
  formatGitHubFile as formatGitHubFileEffect,
  formatGitHubReview as formatGitHubReviewEffect,
} from './github/format.ts';
import { presentationFixture } from './review.fixture.ts';

const readReviewProjection = (...args: Parameters<typeof readReviewProjectionEffect>) =>
  Effect.runSync(readReviewProjectionEffect(...args));
const formatCliReview = (...args: Parameters<typeof formatCliReviewEffect>) =>
  Effect.runSync(formatCliReviewEffect(...args));
const formatFileRecord = (...args: Parameters<typeof formatFileRecordEffect>) =>
  Effect.runSync(formatFileRecordEffect(...args));
const formatFileReview = (...args: Parameters<typeof formatFileReviewEffect>) =>
  Effect.runSync(formatFileReviewEffect(...args));
const formatGitHubFinding = (...args: Parameters<typeof formatGitHubFindingEffect>) =>
  Effect.runSync(formatGitHubFindingEffect(...args));
const formatGitHubFile = (...args: Parameters<typeof formatGitHubFileEffect>) =>
  Effect.runSync(formatGitHubFileEffect(...args));
const formatGitHubReview = (...args: Parameters<typeof formatGitHubReviewEffect>) =>
  Effect.runSync(formatGitHubReviewEffect(...args));

function stableBudgetTime(output: string): string {
  return output.replace(
    /Time: \d+ \/ (\d+) ms; \d+ ms remaining/gu,
    'Time: <elapsed> / $1 ms; <remaining> ms remaining',
  );
}

it('renders a compact terminal summary without repeating per-file model prose', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const before = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const output = formatCliReview(fixture.result.projection, {
      columns: 88,
      artifacts: { directory: fixture.outputDirectory, provenanceSha256: 'a'.repeat(64) },
    });
    expect(output).toMatch(/^REDLINE {2}COMPLETED\n/u);
    expect(output).toContain('Reviewed  1 / 1');
    expect(output).toContain('Omitted  0');
    expect(output).toContain('Findings  0');
    expect(output).toContain('Verdict   Mergeable');
    expect(output).not.toContain('Synthetic fixture does not attest semantic analysis.');
    expect(output).not.toContain('Selected index query observed');
    const verbose = formatCliReview(fixture.result.projection, { verbose: true });
    expect(verbose).toContain('Synthetic fixture does not attest semantic analysis.');
    expect(verbose).toContain('Selected index query observed: false');
    expect(output).toContain('Reports');
    expect(output).toContain('reviews/review.md');
    expect(output).toContain('reviews/review.json');
    expect(output).toContain('Provenance SHA-256: ' + 'a'.repeat(64));
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it('explains a file-local tool refusal without inventing a global count denominator', async () => {
  const fixture = await presentationFixture(
    undefined,
    {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
      reviewToolBatchSize: () => 2,
    },
    async (fixture) => {
      fixture.configuration.mcp = [];
      Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 1 });
    },
  );
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { verbose: true, columns: 200 });
    expect(output).toContain('File tool-call allowance reached: 1 / 1 calls');
    expect(output).toContain('review.maxToolCallsPerFile');
    expect(output).toContain('Tool calls: 1 (no global count cap).');
    expect(output).not.toContain('run.maxToolCalls');
    expect(output).not.toContain('undefined');
    const markdown = formatFileReview(fixture.result.projection);
    expect(markdown).toContain('maxToolCallsPerFile');
    expect(markdown).not.toContain('run.maxToolCalls');
  } finally {
    await fixture.close();
  }
});

it('explains attempt stages, unknown usage and configured timeouts in CLI and Markdown', async () => {
  const fixture = await presentationFixture(undefined, {
    reviewFailure: { status: 401, message: 'synthetic-selected-token private provider text' },
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { verbose: true, columns: 160 });
    expect(output).toContain('model/model-provider HTTP 401');
    expect(output).toContain('Timeout 2000 ms');
    expect(output).toContain('output tokens unavailable');
    expect(output).toContain('finish unavailable');
    expect(output).not.toContain('private provider text');
    expect(output).not.toContain('synthetic-selected-token');
    const markdown = formatFileReview(fixture.result.projection);
    expect(markdown).toContain('model/model\\-provider');
    expect(markdown).toContain('Timeout 2000 ms');
    expect(formatFileRecord(fixture.result.projection, '000001')).toContain('output tokens unavailable');
  } finally {
    await fixture.close();
  }
});

it('shows the actual missing document fields in the default CLI omission summary', async () => {
  const fixture = await presentationFixture(undefined, { omitImpact: true });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { columns: 200 });
    expect(output).toContain('Model response omitted required fields: /impactAnalysis.');
    expect(output).not.toContain('The model output failed the required document schema.');
  } finally {
    await fixture.close();
  }
});

it('distinguishes an uncaptured optional lookup from lost evidence without printing the requested path', () =>
  Effect.acquireUseRelease(
    Effect.tryPromise(() =>
      presentationFixture(undefined, {
        reviewToolName: 'capture_read_file',
        reviewToolArguments: { path: 'private-lookup.ts', startLine: 1, endLine: 1 },
        repeatReviewTools: true,
      }),
    ),
    (fixture) =>
      Effect.sync(() => {
        const { projection } = fixture.result;
        if (projection === undefined) throw new Error('Missing projection');
        for (const output of [formatCliReview(projection, { columns: 200 }), formatFileReview(projection)]) {
          expect(output).toContain('The requested path was not part of the captured source');
          expect(output).not.toContain('private-lookup.ts');
        }
      }),
    (fixture) => Effect.promise(() => fixture.close()),
  ).pipe(Effect.runPromise));

it('explains captured-tool failures in the default CLI summary and Markdown', async () => {
  const fixture = await presentationFixture(
    undefined,
    {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 1 },
    },
    async (fixture) => {
      fixture.configuration.review.maxAttempts = 1;
    },
  );
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const cli = formatCliReview(fixture.result.projection, { columns: 200 });
    expect(cli).toContain('Tool capture_read_file failed');
    expect(cli).toContain('invalid-line-range');
    expect(cli).toContain('start within the file');
    const markdown = formatFileReview(fixture.result.projection);
    expect(markdown).toContain('capture\\_read\\_file');
    expect(markdown).toContain('invalid\\-line\\-range');
    expect(formatFileRecord(fixture.result.projection, '000001')).toContain('invalid\\-line\\-range');
  } finally {
    await fixture.close();
  }
});

it.each([
  [{ omitImpact: true }, { subcode: 'json-schema', path: '', schemaPath: '#/required', keyword: 'required' }],
  [
    {
      reviewResponse: {
        choices: [
          {
            finish_reason: 'tool_calls',
            message: { role: 'assistant', content: null, 'private-provider-field': 'private value' },
          },
        ],
      },
    },
    { subcode: 'native-unexpected-field', path: '/choices/0/message' },
  ],
] as const)('persists and projects credential-safe rejection details %#', async (options, rejection) => {
  const fixture = await presentationFixture(undefined, options);
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const text = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const report = parseReviewDocument(JSON.parse(text));
    expect(report.records[0]!.attempts).toHaveLength(2);
    for (const attempt of report.records[0]!.attempts) expect(attempt.failure).toMatchObject({ rejection });
    const outputs = [
      text,
      await readFile(join(fixture.outputDirectory, 'reviews/000001.json'), 'utf8'),
      formatCliReview(fixture.result.projection, { verbose: true, columns: 200 }),
      formatFileReview(fixture.result.projection),
      formatFileRecord(fixture.result.projection, '000001'),
    ];
    expect(outputs[2]).toContain(`Rejection ${rejection.subcode}`);
    expect(outputs[2]).toContain(`path ${rejection.path || '<root>'}`);
    const schemaDiagnostic = 'schemaPath' in rejection ? `schema ${rejection.schemaPath}` : rejection.subcode;
    expect(outputs[2]).toContain(schemaDiagnostic);
    expect(outputs[3]).toContain(rejection.subcode.replaceAll('-', '\\-'));
    for (const output of outputs) {
      expect(output).not.toContain('private-provider-field');
      expect(output).not.toContain('private value');
      expect(output).not.toContain('synthetic-selected-token');
    }
  } finally {
    await fixture.close();
  }
});

it('rejects inconsistent capture omission counts and completed reviews with missing required source', async () => {
  const fixture = await presentationFixture();
  try {
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    if (document.coverage.capture === null) throw new Error('Missing capture coverage');
    const capture = document.coverage.capture;
    for (const invalid of [
      { ...capture, omittedSourceFiles: 1 },
      { ...capture, omittedSourceFiles: 1, omittedRequiredSourceFiles: 1 },
    ])
      expect(() => parseReviewDocument({ ...document, coverage: { ...document.coverage, capture: invalid } })).toThrow(
        'Inconsistent capture coverage',
      );
  } finally {
    await fixture.close();
  }
});

it('styles terminal badges, metrics and headings without changing report text or saved JSON', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const before = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const options = { columns: 88, artifacts: { directory: fixture.outputDirectory } };
    const plain = formatCliReview(fixture.result.projection, { ...options, isTTY: false, color: true });
    const colored = formatCliReview(fixture.result.projection, { ...options, isTTY: true, color: true });
    expect(colored).toContain('\u001b[42m');
    expect(colored).toContain('\u001b[36m');
    expect(stripVTControlCharacters(colored)).toBe(plain);
    expect(formatCliReview(fixture.result.projection, { ...options, isTTY: true, color: false })).toBe(plain);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it('groups complete Markdown details below a readable summary and file table', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatFileReview(fixture.result.projection);
    expect(output).toContain('# Redline review\n');
    expect(output).toContain('| Reviewed | Omitted | Excluded | Findings |');
    expect(output).toContain('| 1 / 1 | 0 | 0 | 0 |');
    expect(output).toContain('## Files\n\n| File | Result | Model-reported impact |');
    expect(output).toContain('<details>\n<summary>Show model-reported context for 1 file</summary>');
    expect(output).toContain('Synthetic fixture does not attest semantic analysis\\.');
    expect(output.indexOf('<details>')).toBeGreaterThan(output.indexOf('## Limitations'));
    expect(output).toContain('**Selected index query observed:** false');
    expect(output).toContain('</details>');
  } finally {
    await fixture.close();
  }
});

it('groups recorded omission reasons without listing every file or implying a clean review', async () => {
  const fixture = await presentationFixture(undefined, undefined, async (fixture) => {
    for (let index = 0; index < 29; index++)
      await writeFile(
        join(fixture.repository, `file-${String(index).padStart(2, '0')}.ts`),
        `export const value = ${index};\n`,
      );
    fixture.git('add', '.');
    fixture.git('commit', '--quiet', '-m', 'presentation batch');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    Object.assign(fixture.configuration.run, {
      maxModelCalls: 39,
      maxOutputTokens: 100000,
      timeout: 600000,
      maxRequest: 16777216,
      maxResponse: 16777216,
      maxConversation: 2097152,
    });
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const view = readReviewProjection(fixture.result.projection);
    expect(view.coverage).toMatchObject({ reviewedFiles: 19, omittedFiles: 11, complete: false });
    const output = formatCliReview(fixture.result.projection, {
      artifacts: { directory: '<output>', provenanceSha256: 'a'.repeat(64) },
    });
    expect(output).toContain('REDLINE  INCOMPLETE');
    expect(output).toContain('Reviewed  19 / 30   Omitted  11   Findings  0');
    expect(output).toContain('Verdict   Inconclusive');
    expect(output).toContain('Zero findings is not a clean result.');
    expect(output).not.toContain('Synthetic fixture does not attest semantic analysis.');
    expect(output).not.toContain('Omitted files');
    expect(output).not.toContain('Excluded files');
    expect(output).toContain('11 files: Review limit reached: 39 / 39 calls');
    const verbose = formatCliReview(fixture.result.projection, { verbose: true });
    for (const record of view.records.filter((record) => record.outcome === 'omitted')) {
      expect(output).not.toContain('  ' + record.path + '\n');
      expect(verbose).toContain('  ' + record.path + '\n');
    }
    const flattened = output.replace(/\s+/gu, ' ');
    for (const limitation of view.limitations) expect(flattened).toContain(limitation.message);
    const markdown = formatFileReview(fixture.result.projection);
    expect(markdown).toContain('> **INCOMPLETE** · Verdict: **inconclusive**');
    expect(markdown).toContain('| 19 / 30 | 11 | 0 | 0 |');
    expect(markdown.match(/\*\*omitted\*\*/gu)).toHaveLength(11);
    expect(stableBudgetTime(output)).toMatchSnapshot('compact incomplete review');
  } finally {
    await fixture.close();
  }
});

it('explains recorded rejection and verification limits without inventing findings or changing artifacts', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ evidence: 'invented evidence' })],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const path = join(fixture.outputDirectory, 'reviews/review.json');
    const before = await readFile(path, 'utf8');
    const output = formatCliReview(fixture.result.projection);
    expect(output).toContain('Finding evidence differs from the diff');
    const plain = output.replace(/\s+/gu, ' ');
    expect(plain).toContain('Confirm findings and test proposed fixes before use.');
    expect(plain).toContain('every changed function or class');
    expect(plain).toContain('Coverage limits, not stopping errors');
    expect(output).not.toContain('HIGH  The retry drops the cancellation signal');
    expect(output).not.toContain('Omitted files');
    expect(await readFile(path, 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it('prioritizes validated findings and supplied fix diffs with colored added and removed code', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ suggestedChange: 'return retry(request, signal);' })],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const path = join(fixture.outputDirectory, 'reviews/review.json');
    const before = await readFile(path, 'utf8');
    const colored = formatCliReview(fixture.result.projection, { isTTY: true, color: true });
    const plain = stripVTControlCharacters(colored);
    expect(plain).toContain('HIGH  The retry drops the cancellation signal');
    expect(plain).toContain('-return retry(request);');
    expect(plain).toContain('+return retry(request, signal);');
    expect(colored).toContain('\u001b[32m');
    expect(colored).toContain('\u001b[31m');
    expect(plain.indexOf('Findings\n')).toBeLessThan(plain.indexOf('Limitations\n'));
    expect(plain).toContain('Proposed fix, not applied or test-verified');
    expect(await readFile(path, 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it.each([
  { reason: 'Recorded omission\n\u001b[31munsafe', expected: 'Recorded omission unsafe' },
  { reason: '\u001b[31m', expected: 'No omission reason was recorded.' },
  {
    reason: 'Recorded omission synthetic-selected-token',
    expected: 'The credential guard rejected unsafe model data.',
  },
])('sanitizes omission reasons without bypassing the credential guard: $expected', async ({ reason, expected }) => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'omitted',
    contextRequests: [],
    findings: [],
    reason,
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const path = join(fixture.outputDirectory, 'reviews/review.json');
    const before = await readFile(path, 'utf8');
    const output = formatCliReview(fixture.result.projection);
    expect(output.replace(/\s+/gu, ' ')).toContain(expected);
    expect(output).not.toContain('synthetic-selected-token');
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('Omitted files');
    expect(await readFile(path, 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it('formats a bounded execution warning without hiding its security meaning', () => {
  const warning = formatLocalExecutionWarning({ columns: 40, isTTY: false, color: true });
  expect(warning).toContain('UNSANDBOXED');
  expect(warning.replace(/\s+/gu, ' ')).toContain(
    'Explicitly configured MCP tools can access files, networks and commands.',
  );
  expect(warning.replace(/\s+/gu, ' ')).toContain('Redline does not run reviewed builds or scripts itself.');
  expect(warning.split('\n').every((line) => line.length < 40)).toBe(true);
  expect(warning).not.toContain('\u001b');
  const colored = formatLocalExecutionWarning({ columns: 40, isTTY: true, color: true });
  expect(colored).toContain('\u001b[43m');
  expect(stripVTControlCharacters(colored)).toBe(warning);
});

it('keeps collapsed model context inert without changing its recorded claims', async () => {
  const summary = '</details><script>untrusted</script> [link](javascript:alert(1)) \u001b[31mcontext';
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    contextRequests: [],
    findings: [],
    impactAnalysis: { status: 'not-applicable', changedSymbols: [], callers: [], summary, limitation: '' },
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const projection = fixture.result.projection;
    const before = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const markdown = formatFileReview(projection);
    expect(markdown).toContain('&lt;/details&gt;&lt;script&gt;');
    expect(markdown).not.toContain('<script>');
    expect(markdown.match(/<\/details>/gu)).toHaveLength(1);
    expect(markdown).not.toContain('\u001b');
    expect(formatCliReview(projection, { verbose: true })).not.toContain('\u001b');
    expect(readReviewProjection(projection).records[0]?.impactAnalysis?.summary).toBe(summary);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).toBe(before);
  } finally {
    await fixture.close();
  }
});

it('bounds report paths and the full digest on narrow terminals without interpreting controls', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    for (const columns of [2, 8, 24, 80]) {
      const output = formatCliReview(fixture.result.projection, {
        columns,
        artifacts: { directory: '/tmp/\u001b[31mreports/' + 'long-path/'.repeat(10), provenanceSha256: '0'.repeat(64) },
      });
      expect(output.split('\n').every((line) => line.length < columns)).toBe(true);
      expect(output).not.toContain('\u001b');
      expect(output.replace(/\s/gu, '')).toContain('ProvenanceSHA-256:' + '0'.repeat(64));
    }
  } finally {
    await fixture.close();
  }
});

it('wraps long report paths at separators instead of splitting normal filenames', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, {
      columns: 100,
      artifacts: { directory: '/tmp/' + 'a'.repeat(63) },
    });
    expect(output.split('\n').some((line) => line.trim() === 'review.json')).toBe(true);
    expect(output.split('\n').every((line) => line.length < 100)).toBe(true);
  } finally {
    await fixture.close();
  }
});

it('wraps CJK impact text by independently calculated terminal cells', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    contextRequests: [],
    findings: [],
    impactAnalysis: {
      status: 'not-applicable',
      changedSymbols: [],
      callers: [],
      summary: '界'.repeat(23),
      limitation: '',
    },
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { columns: 24, verbose: true });
    // One reserved column and four indent cells leave 19 cells: nine two-cell glyphs per line.
    expect(output.split('\n').filter((line) => line.includes('界'))).toEqual([
      '    ' + '界'.repeat(9),
      '    ' + '界'.repeat(9),
      '    ' + '界'.repeat(5),
    ]);
  } finally {
    await fixture.close();
  }
});

it.each([
  {
    name: 'combining accents',
    glyph: 'e\u0301',
    count: 24,
    expected: ['    ' + 'e\u0301'.repeat(19), '    ' + 'e\u0301'.repeat(5)],
  },
  { name: 'two-cell emoji', glyph: '😀', count: 12, expected: ['    ' + '😀'.repeat(9), '    ' + '😀'.repeat(3)] },
])('preserves $name graphemes while fitting terminal cells', async ({ glyph, count, expected }) => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    contextRequests: [],
    findings: [],
    impactAnalysis: {
      status: 'not-applicable',
      changedSymbols: [],
      callers: [],
      summary: glyph.repeat(count),
      limitation: '',
    },
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { columns: 24, verbose: true });
    expect(output.split('\n').filter((line) => line.includes(glyph))).toEqual(expected);
  } finally {
    await fixture.close();
  }
});

it.each(['LEFT', 'RIGHT'] as const)('uses native GitHub suggestions only for applicable %s findings', async (side) => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      finding({
        side,
        evidence: side === 'LEFT' ? 'return request;' : 'return retry(request);',
        remediationStatus: 'proposed',
        suggestedChange: 'return retry(request, signal);',
      }),
    ],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const projection = fixture.result.projection;
    const first = readReviewProjection(projection).findings[0];
    if (first === undefined) throw new Error('Missing finding');
    const body = formatGitHubFinding(
      projection,
      { repository: 'owner/repo', pullRequest: 260, head: fixture.head },
      first.id,
    );
    expect(body.includes('```suggestion\n')).toBe(side === 'RIGHT');
    expect(body).toContain(
      side === 'LEFT'
        ? 'Proposed diff, apply manually:\n\n```diff\n-return request;\n+return retry(request, signal);\n```'
        : '```suggestion\nreturn retry(request, signal);\n```',
    );
  } finally {
    await fixture.close();
  }
});

it('keeps source-validated delete-only proposals manual and rejects changed evidence before issuing a handle', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ remediationStatus: 'proposed', suggestedChange: 'return retry(request, signal);' })],
  });
  try {
    const signal = new AbortController().signal;
    const outputDirectory = join(fixture.root, 'compatibility');
    const capture = await new GitRevisionSource(
      {
        repository: fixture.repository,
        base: fixture.base,
        outputDirectory,
        target: { kind: 'revision', head: fixture.head, comparison: 'direct' },
      },
      fixture.environment,
    ).capture(signal);
    const original = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    const document = {
      ...original,
      limitations: [
        ...original.limitations,
        { code: 'diagnostic', required: false, message: 'synthetic-presentation-secret' },
      ],
      records: original.records.map((record) => ({
        ...record,
        findings: record.findings.map((finding) => ({ ...finding, suggestion: '-return retry(request);' })),
      })),
      findings: original.findings.map((finding) => ({ ...finding, suggestion: '-return retry(request);' })),
    };
    const validate = validateReviewForPresentation(
      document,
      { outputDirectory, capture },
      { secrets: { model: 'synthetic-presentation-secret' } },
    );
    const { projection } = await Effect.runPromise(validate, { signal });
    const repeated = await Effect.runPromise(validate, { signal });
    expect(repeated.projection).not.toBe(projection);
    expect(readReviewProjection(repeated.projection)).toEqual(readReviewProjection(projection));
    expect(readReviewProjection(projection).limitations.at(-1)?.message).toBe('[REDACTED]');
    expect(formatCliReview(projection)).not.toContain('synthetic-presentation-secret');
    const first = readReviewProjection(projection).findings[0];
    if (first === undefined) throw new Error('Missing finding');
    const body = formatGitHubFinding(
      projection,
      { repository: 'owner/repo', pullRequest: 260, head: fixture.head },
      first.id,
    );
    expect(body).toContain('```diff\n-return retry(request);\n```');
    expect(body).not.toContain('```suggestion\n');
    const changedEvidence = {
      ...document,
      records: document.records.map((record) => ({
        ...record,
        findings: record.findings.map((finding) => ({ ...finding, evidence: 'forged' })),
      })),
    };
    await expect(
      Effect.runPromise(validateReviewForPresentation(changedEvidence, { outputDirectory, capture }, { secrets: {} }), {
        signal,
      }),
    ).rejects.toThrow('diff');
  } finally {
    await fixture.close();
  }
});

it('does not present rejected model findings and retains artifacts after a later GitHub formatting failure', async () => {
  const marker = 'RAW MODEL DIAGNOSTIC MUST NOT LEAK';
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ title: marker, evidence: 'invented bytes', impact: 'synthetic-selected-token' })],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const projection = fixture.result.projection;
    expect(fixture.result.status).toBe('incomplete');
    const scope = { repository: 'owner/repo', pullRequest: 260, head: fixture.head };
    const before = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    for (const output of [
      formatCliReview(projection),
      formatFileReview(projection),
      formatGitHubReview(projection, scope),
    ]) {
      expect(output).not.toContain(marker);
      expect(output).not.toContain('synthetic-selected-token');
      expect(output).toMatch(/\bincomplete\b/iu);
    }
    expect(() => formatGitHubFinding(projection, scope, 'invented-id')).toThrow('Unknown presentation finding');
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).toBe(before);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).toContain('**INCOMPLETE**');
  } finally {
    await fixture.close();
  }
});

it.each([undefined, 'const fence = "````";'])(
  'quotes optional replacement content with safe GitHub fences: %s',
  async (replacement) => {
    const fixture = await presentationFixture({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        finding(replacement === undefined ? {} : { remediationStatus: 'proposed', suggestedChange: replacement }),
      ],
    });
    try {
      if (fixture.result.projection === undefined) throw new Error('Missing projection');
      const projection = fixture.result.projection;
      const first = readReviewProjection(projection).findings[0];
      if (first === undefined) throw new Error('Missing finding');
      const scope = { repository: 'owner/repo', pullRequest: 260, head: fixture.head };
      const output = formatGitHubFinding(projection, scope, first.id);
      expect(output.includes('suggestion\n')).toBe(replacement !== undefined);
      expect(output).toContain(
        replacement === undefined ? 'Fix prompt for a coding agent:' : '`````suggestion\nconst fence = "````";\n`````',
      );
    } finally {
      await fixture.close();
    }
  },
);

it('sanitizes reviewed text, bounds narrow terminals and refuses sanitized apply-able changes', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      finding({
        title: '\u001b[31m<script>reviewed</script>\u001b[0m \u202e😀',
        remediationStatus: 'proposed',
        suggestedChange: '\tconst text = "````";\nreturn retry(request, signal);',
      }),
    ],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const projection = fixture.result.projection;
    const first = readReviewProjection(projection).findings[0];
    if (first === undefined) throw new Error('Missing finding');
    const scope = { repository: 'owner/repo', pullRequest: 260, head: fixture.head };
    const markdown = formatFileReview(projection);
    expect(markdown).toContain('&lt;script&gt;');
    expect(markdown).not.toContain('<script>');
    expect(markdown).toContain('`````diff\n-return retry(request);\n+    const text = "````";');
    const github = formatGitHubFinding(projection, scope, first.id);
    expect(github).toContain('Proposed diff, apply manually:');
    expect(github).not.toContain('```suggestion\n');
    expect(github).not.toContain('<script>');
    for (const columns of [2, 8, 24, 80]) {
      const terminal = formatCliReview(projection, { columns, isTTY: true, color: false });
      // This fixture has only ASCII and one two-cell emoji after sanitization.
      expect(terminal.split('\n').every((line) => line.replaceAll('😀', 'xx').length < columns)).toBe(true);
      expect(terminal).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
      expect(terminal.replaceAll('\n', '')).toContain(columns === 2 ? '?' : '😀');
    }
    for (const output of [markdown, github, formatCliReview(projection)]) {
      for (const control of ['\u001b', '\u0000', '\u202e', '\r']) expect(output).not.toContain(control);
      expect(output).not.toContain('synthetic-selected-token');
    }
    expect(formatCliReview(projection, { isTTY: true, color: true })).toContain('\u001b[31m');
  } finally {
    await fixture.close();
  }
});

it('persists formatter output with finding evidence, fix guidance and quoted replacement bytes', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ remediationStatus: 'proposed', suggestedChange: 'return retry(request, signal);' })],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const expected = formatFileReview(fixture.result.projection);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).toBe(expected);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/000001.md'), 'utf8')).toBe(
      formatFileRecord(fixture.result.projection, '000001'),
    );
    expect(expected).toContain('```diff\n-return retry(request);\n+return retry(request, signal);\n```');
    expect(expected).toContain('#### Evidence\n\n```text\nreturn retry(request);\n```');
    expect(expected).toContain('#### Fix prompt');
    expect(expected).not.toContain('\n> \n');
    expect(formatCliReview(fixture.result.projection)).toContain('\n\nFindings\n  run.ts\n');
    expect(stableBudgetTime(formatCliReview(fixture.result.projection))).toMatchSnapshot('terminal finding cards');
    expect(
      stableBudgetTime(expected)
        .replaceAll(fixture.base, '<base>')
        .replaceAll(fixture.head, '<head>')
        .replace(/elapsed \d+ ms/gu, 'elapsed <elapsed> ms'),
    ).toMatchSnapshot('saved Markdown review');
  } finally {
    await fixture.close();
  }
});
it('renders GitHub bodies and existing ownership markers without publishing', async () => {
  const fixture = await presentationFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ remediationStatus: 'proposed', suggestedChange: 'return retry(request, signal);' })],
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const projection = fixture.result.projection;
    const scope = { repository: 'owner/repo', pullRequest: 260, head: fixture.head };
    const first = readReviewProjection(projection).findings[0];
    if (first === undefined) throw new Error('Missing finding');
    const id = first.id;
    const comment = formatGitHubFinding(projection, scope, id);
    expect(comment).toContain('```suggestion\nreturn retry(request, signal);\n```');
    expect(comment).not.toContain('```suggestion\n+');
    expect(comment.trimEnd().split('\n').at(-1)).toBe(`<!-- redline:finding:v1 id=${id} head=${fixture.head} -->`);
    expect(formatGitHubFile(projection, scope, '000001').trimEnd().split('\n').at(-1)).toBe(
      `<!-- redline:file:v1 file=000001 head=${fixture.head} -->`,
    );
    const summary = formatGitHubReview(projection, scope);
    expect(summary).toContain('## Redline pull request review');
    expect(summary).toMatchSnapshot('GitHub summary');
    expect(comment.replaceAll(fixture.head, '<head>')).toMatchSnapshot('GitHub finding');
    expect(summary.trimEnd().split('\n').at(-1)).toBe('<!-- redline:summary:v2 repository=owner%2Frepo pr=260 -->');
    expect(() => formatGitHubReview(projection, { ...scope, head: fixture.base })).toThrow('scope');
  } finally {
    await fixture.close();
  }
});

it('renders completed terminal totals without colors or progress for redirected output', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatCliReview(fixture.result.projection, { isTTY: false, color: true, columns: 88 });
    expect(output.split('\n').slice(0, 3).join('\n')).toBe(
      'REDLINE  COMPLETED\n' + '─'.repeat(60) + '\nReviewed  1 / 1   Omitted  0   Findings  0',
    );
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('\r');
    expect(output).toContain('--verbose');
    expect(output).not.toContain('Selected index query observed');
    expect(stableBudgetTime(output)).toMatchSnapshot('redirected terminal review');
  } finally {
    await fixture.close();
  }
});

it('returns an immutable presentation handle only after the application persists validated artifacts', async () => {
  const fixture = await presentationFixture();
  try {
    expect(fixture.result.status).toBe('completed');
    expect(fixture.result).toHaveProperty('projection');
    expect(Object.isFrozen(Reflect.get(fixture.result, 'projection'))).toBe(true);
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const view = readReviewProjection(fixture.result.projection);
    expect(Object.isFrozen(view.findings)).toBe(true);
    expect(Object.isFrozen(view.records[0]?.attempts)).toBe(true);
    expect(Reflect.set(view.identity, 'head', 'forged')).toBe(false);
    const persisted = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    for (const raw of [persisted, { ...fixture.result.projection }, { findings: [] }]) {
      expect(() => Reflect.apply(formatFileReview, undefined, [raw])).toThrow('core-validated');
      expect(() => Reflect.apply(formatCliReview, undefined, [raw])).toThrow('core-validated');
      expect(() => Reflect.apply(formatGitHubReview, undefined, [raw, {}])).toThrow('core-validated');
    }
  } finally {
    await fixture.close();
  }
});

it('renders a saved Markdown review from the validated handoff', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const output = formatFileReview(fixture.result.projection);
    expect(output).toContain('# Redline review\n\n> **COMPLETED** · Verdict: **mergeable**');
    expect(output).toContain('| 1 / 1 | 0 | 0 | 0 |');
    expect(output).toContain('### run\\.ts');
    expect(output).not.toContain('synthetic-selected-token');
  } finally {
    await fixture.close();
  }
});
