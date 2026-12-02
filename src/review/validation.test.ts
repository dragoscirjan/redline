import { describe, expect, it } from 'vitest';
import { finding } from './report.fixture.ts';
import { FileReviewValidator, parseFileReviewDocument } from './report.ts';

const oldSource = 'function run() {\n  return request;\n}\n';
const newSource = 'function run() {\n  const request = pending;\nreturn retry(request);\n}\n';
const diff =
  '@@ -1,3 +1,4 @@\n function run() {\n-  return request;\n+  const request = pending;\n+return retry(request);\n }\n';
const context = {
  file: {
    id: '000001',
    status: 'M',
    oldPath: 'run.ts',
    newPath: 'run.ts',
    similarity: null,
    additions: 2,
    deletions: 1,
    binary: false,
    reviewed: true,
    exclusionReason: null,
    diffFile: 'diffs/000001.diff',
    baseFile: 'base-files/000001',
  },
  diff,
  findingScope: 'defects' as const,
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  sources: [
    { revision: 'a'.repeat(40), path: 'run.ts', text: oldSource },
    { revision: 'b'.repeat(40), path: 'run.ts', text: newSource },
  ],
};

describe('authoritative finding validation', () => {
  it('preserves parse and trigger rejections alongside independently valid candidates', () => {
    const document = parseFileReviewDocument(
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        findings: [{ ...finding(), confidence: 2 }, finding(), finding({ startLine: 1 })],
        contextRequests: [],
      }),
    );
    const result = new FileReviewValidator().validateCandidates(document, context);
    expect(result.candidateIndices).toEqual([1]);
    expect(result.findings).toHaveLength(1);
    expect(result.rejectedCandidates).toMatchObject([
      { index: 0, stage: 'parse' },
      { index: 2, stage: 'validation' },
    ]);
  });

  it.each([
    finding({ startLine: 1 }),
    finding({ endLine: 4 }),
    finding({ evidence: 'return retry(request); ' }),
    finding({ classification: 'risk' }),
    finding({
      supportingEvidence: [
        {
          role: 'contract',
          revision: 'c'.repeat(40),
          path: 'caller.ts',
          startLine: 1,
          endLine: 1,
          evidence: 'retry()',
        },
      ],
    }),
    finding({
      supportingEvidence: [
        { role: 'contract', revision: 'b'.repeat(40), path: 'run.ts', startLine: 1, endLine: 1, evidence: 'invented' },
      ],
    }),
  ])('rejects invalid triggers and source claims %#', (candidate) => {
    expect(() => new FileReviewValidator().validateFinding(candidate, context)).toThrow();
  });

  it('rejects binary, excluded and source-disagreeing targets', () => {
    const validator = new FileReviewValidator();
    expect(() =>
      validator.validateFinding(finding(), { ...context, file: { ...context.file, binary: true } }),
    ).toThrow();
    expect(() =>
      validator.validateFinding(finding(), { ...context, file: { ...context.file, reviewed: false } }),
    ).toThrow();
    expect(() => validator.validateFinding(finding(), { ...context, sources: [] })).toThrow('captured source');
  });

  it('deduplicates equivalent claims and rejects contradictory claims on the same trigger', () => {
    const make = (findings: unknown[]) =>
      parseFileReviewDocument(
        JSON.stringify({ version: 4, fileId: '000001', outcome: 'findings', findings, contextRequests: [] }),
      );
    const validator = new FileReviewValidator();
    expect(validator.validateCandidates(make([finding(), finding()]), context).findings).toHaveLength(1);
    expect(validator.validateCandidates(make([finding(), finding({ severity: 'low' })]), context)).toMatchObject({
      findings: [],
      rejectedCandidates: [{ code: 'candidate-conflict' }, { code: 'candidate-conflict' }],
    });
    expect(() => validator.validateCandidates({ ...make([finding()]), fileId: '000002' }, context)).toThrow('identity');
  });

  it('accepts byte-identical supporting evidence only from the captured base or head', () => {
    expect(
      new FileReviewValidator().validateFinding(
        finding({
          supportingEvidence: [
            {
              role: 'contract',
              revision: context.base,
              path: 'run.ts',
              startLine: 2,
              endLine: 2,
              evidence: '  return request;',
            },
          ],
        }),
        context,
      ),
    ).toHaveProperty('id');
  });

  it('rejects graph provenance that was not supplied by an authoritative context adapter', () => {
    const reference = {
      provider: 'gitnexus',
      providerVersion: '1',
      snapshotRevision: 'a'.repeat(40),
      capability: 'callers',
      query: 'retry',
      relationship: 'caller -> retry',
      resolution: 'exact' as const,
      graphFactDigest: 'sha256:eb628524d458d8ac50226c9a57908a6741c0c07d1ba0e61fdd03383077e941f5' as const,
    };
    expect(() => new FileReviewValidator().validateFinding(finding({ graphReferences: [reference] }), context)).toThrow(
      'graph',
    );
  });

  it('rejects a truncated authoritative diff rather than guessing changed lines', () => {
    expect(() =>
      new FileReviewValidator().validateFinding(finding(), {
        ...context,
        diff: diff.replace('@@ -1,3 +1,4 @@', '@@ -1,3 +1,20 @@'),
      }),
    ).toThrow('hunk');
  });

  it.each(['different-path', 'same-type', 'third-block'] as const)('rejects invalid %s type-change blocks', (kind) => {
    const deleted =
      'diff --git a/run.ts b/run.ts\ndeleted file mode 120000\n--- a/run.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-target.ts\n';
    const header = kind === 'different-path' ? 'diff --git a/other.ts b/other.ts' : 'diff --git a/run.ts b/run.ts';
    const mode = kind === 'same-type' ? '120000' : '100644';
    const added = `${header}\nnew file mode ${mode}\n--- /dev/null\n+++ b/run.ts\n@@ -0,0 +1,4 @@\n+function run() {\n+  const request = pending;\n+return retry(request);\n+}\n`;
    expect(() =>
      new FileReviewValidator().validateFinding(finding(), {
        ...context,
        diff: deleted + added + (kind === 'third-block' ? added : ''),
      }),
    ).toThrow('hunk');
  });

  it('accepts a changed trigger only when its captured source also agrees', () => {
    const validated = new FileReviewValidator().validateFinding(finding(), context);
    expect(validated).toMatchObject({ ...finding(), id: expect.stringMatching(/^f-[0-9a-f]{24}$/u) });
    expect(new FileReviewValidator().validateFinding(finding(), context).id).toBe(validated.id);
  });
});
