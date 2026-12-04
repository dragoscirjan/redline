import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseReviewDocument } from '../review/document.ts';
import { finding } from '../review/report.fixture.ts';
import { readReviewProjection, validateReviewForPresentation } from '../review/validated-report.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import { formatCliReview } from './cli/format.ts';
import { formatFileRecord, formatFileReview } from './file/format.ts';
import { formatGitHubFinding, formatGitHubFile, formatGitHubReview } from './github/format.ts';
import { presentationFixture } from './review.fixture.ts';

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
    const output = formatCliReview(fixture.result.projection, { columns: 24 });
    // Each 界 occupies two cells. Reserving one of 24 columns allows 11 per line, not 23.
    expect(output.split('\n').filter((line) => line.includes('界'))).toEqual(['界'.repeat(11), '界'.repeat(11), '界']);
  } finally {
    await fixture.close();
  }
});

it.each([
  { name: 'combining accents', glyph: 'e\u0301', count: 24, expected: ['e\u0301'.repeat(23), 'e\u0301'] },
  { name: 'two-cell emoji', glyph: '😀', count: 12, expected: ['😀'.repeat(11), '😀'] },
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
    const output = formatCliReview(fixture.result.projection, { columns: 24 });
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
    const { projection } = await validateReviewForPresentation(
      document,
      { outputDirectory, capture },
      { secrets: { model: 'synthetic-presentation-secret' } },
      signal,
    );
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
      validateReviewForPresentation(changedEvidence, { outputDirectory, capture }, { secrets: {} }, signal),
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
      expect(output).toContain('incomplete');
    }
    expect(() => formatGitHubFinding(projection, scope, 'invented-id')).toThrow('Unknown presentation finding');
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).toBe(before);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).toContain('incomplete');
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
    expect(expected).toContain('### Evidence\n\n```text\nreturn retry(request);\n```');
    expect(expected).toContain('### Fix prompt');
    expect(expected).not.toContain('\n> \n');
    expect(formatCliReview(fixture.result.projection)).toContain('\n\nFindings\nrun.ts\n');
    expect(formatCliReview(fixture.result.projection)).toMatchSnapshot('terminal finding cards');
    expect(expected.replaceAll(fixture.base, '<base>').replaceAll(fixture.head, '<head>')).toMatchSnapshot(
      'saved Markdown review',
    );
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
      'Review completed.\nCoverage: 1/1 required files reviewed; 0 omitted; 0 excluded.\nFindings: 0',
    );
    expect(output).not.toContain('\u001b');
    expect(output).not.toContain('\r');
    expect(output).toContain('Context');
    expect(output).toMatchSnapshot('redirected terminal review');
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
    expect(view.records[0]).not.toHaveProperty('attempts');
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
    expect(output).toContain('# Local review\n\nStatus: completed\n');
    expect(output).toContain('Reviewed files: 1\nOmitted files: 0\nFindings: 0');
    expect(output).toContain('## File impact: run\\.ts');
    expect(output).not.toContain('synthetic-selected-token');
  } finally {
    await fixture.close();
  }
});
