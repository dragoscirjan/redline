import { describe, expect, it } from 'vitest';
import { finding } from './report.fixture.ts';
import { parseFileReviewDocument } from './report.ts';

describe('file review document parsing', () => {
  it('preserves a valid finding and its original index when neighboring candidates are malformed', () => {
    const parsed = parseFileReviewDocument(
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        findings: [{ ...finding(), confidence: 2 }, finding(), { ...finding(), unexpected: 'untrusted' }],
        contextRequests: [{ candidateIndex: 1, direction: 'incoming' }],
      }),
    );
    expect(parsed).toMatchObject({
      outcome: 'findings',
      findings: [finding()],
      candidateIndices: [1],
      rejectedCandidates: [
        { index: 0, stage: 'parse', code: 'candidate-schema-invalid' },
        { index: 2, stage: 'parse', code: 'candidate-schema-invalid' },
      ],
      contextRequests: [{ candidateIndex: 1, direction: 'incoming' }],
    });
    expect(parsed.findings[0]).not.toHaveProperty('id');
  });

  it.each([
    { version: 5 },
    { fileId: undefined },
    { outcome: 'passed' },
    { outcome: 'clean', findings: [finding()] },
    { outcome: 'findings', findings: [] },
    { outcome: 'omitted', reason: ' ' },
    { outcome: 'omitted', reason: 'x'.repeat(501) },
    { findings: Array.from({ length: 11 }, () => finding()) },
    { contextRequests: undefined },
    { contextRequests: [{ candidateIndex: 1, direction: 'incoming' }] },
    { contextRequests: [{ candidateIndex: 0, direction: 'execute' }] },
    { contextRequests: [{ candidateIndex: 0, direction: 'incoming', query: 'untrusted' }] },
    { contextRequests: [{ candidateIndex: 0.5, direction: 'incoming' }] },
    { contextRequests: Array.from({ length: 3 }, () => ({ candidateIndex: 0, direction: 'incoming' })) },
    { unexpected: 'untrusted' },
  ])('rejects an invalid document envelope %#', (overrides) => {
    expect(() =>
      parseFileReviewDocument(
        JSON.stringify({
          version: 4,
          fileId: '000001',
          outcome: 'findings',
          findings: [finding()],
          contextRequests: [],
          ...overrides,
        }),
      ),
    ).toThrow();
  });

  it.each([
    { title: '' },
    { title: 'x'.repeat(201) },
    { confidence: -0.1 },
    { confidence: null },
    { startLine: 0 },
    { endLine: 2 },
    { startLine: 1.5 },
    { side: 'BASE' },
    { dimensions: [] },
    { dimensions: ['correctness', 'correctness'] },
    { classification: 'approved' },
    { evidence: 'bad\0line' },
    { assumptions: Array.from({ length: 9 }, () => 'assumption') },
    {
      supportingEvidence: [
        { role: 'contract', revision: 'HEAD', path: 'caller.ts', startLine: 1, endLine: 1, evidence: 'retry()' },
      ],
    },
    { impactPath: { status: 'complete', steps: [] } },
    { impactPath: { status: 'unresolved', steps: [] } },
    {
      impactPath: {
        status: 'complete',
        steps: [{ from: 'caller', to: 'retry', relationship: 'calls', evidence: 'source', referenceIndex: 0 }],
      },
    },
    { verification: { status: 'confirmed', reason: 'The model says so.' } },
    { remediationStatus: 'verified' },
    { suggestedChange: 'x'.repeat(8193) },
  ])('isolates an invalid finding schema without reporting it as clean %#', (overrides) => {
    const parsed = parseFileReviewDocument(
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        findings: [{ ...finding(), ...overrides }],
        contextRequests: [],
      }),
    );
    expect(parsed).toMatchObject({
      outcome: 'findings',
      findings: [],
      candidateIndices: [],
      rejectedCandidates: [{ index: 0, stage: 'parse', code: 'candidate-schema-invalid' }],
    });
  });

  it('accepts a golden graph identity without claiming source validation and rejects a tampered identity', () => {
    const reference = {
      provider: 'gitnexus',
      providerVersion: '1',
      snapshotRevision: 'a'.repeat(40),
      capability: 'callers',
      query: 'retry',
      relationship: 'caller -> retry',
      resolution: 'exact',
      graphFactDigest: 'sha256:eb628524d458d8ac50226c9a57908a6741c0c07d1ba0e61fdd03383077e941f5',
    };
    const make = (graphReference: unknown) =>
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        findings: [
          {
            ...finding(),
            graphReferences: [graphReference],
            impactPath: {
              status: 'complete',
              steps: [{ from: 'caller', to: 'retry', relationship: 'calls', evidence: 'graph', referenceIndex: 0 }],
            },
          },
        ],
        contextRequests: [],
      });
    expect(parseFileReviewDocument(make(reference))).toMatchObject({
      findings: [{ graphReferences: [reference], verification: { status: 'unverified' } }],
      rejectedCandidates: [],
    });
    expect(parseFileReviewDocument(make({ ...reference, relationship: 'invented relationship' }))).toMatchObject({
      findings: [],
      rejectedCandidates: [{ index: 0, code: 'candidate-schema-invalid' }],
    });
  });

  it('retains explicit omission reasons and the existing ten-candidate limit', () => {
    expect(
      parseFileReviewDocument(
        JSON.stringify({
          version: 4,
          fileId: '000001',
          outcome: 'omitted',
          reason: 'Source context is unavailable.',
          contextRequests: [],
        }),
      ),
    ).toMatchObject({ outcome: 'omitted', reason: 'Source context is unavailable.', findings: [] });
    expect(
      parseFileReviewDocument(
        JSON.stringify({
          version: 4,
          fileId: '000001',
          outcome: 'findings',
          findings: Array.from({ length: 10 }, () => finding()),
          contextRequests: [],
        }),
      ).findings,
    ).toHaveLength(10);
  });

  it('does not disclose raw model text through syntax or candidate rejection errors', () => {
    expect(() => parseFileReviewDocument('{ synthetic-sensitive-marker')).toThrow(
      /^review document is not valid JSON$/u,
    );
    const parsed = parseFileReviewDocument(
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        findings: [{ ...finding(), 'synthetic-sensitive-marker': 'synthetic-sensitive-marker' }],
        contextRequests: [],
      }),
    );
    expect(parsed.rejectedCandidates[0]?.reason).not.toContain('synthetic-sensitive-marker');
  });

  it.each(['null', '[]', '1', '"answer"'])('rejects a non-object root %s', (raw) => {
    expect(() => parseFileReviewDocument(raw)).toThrow('must be an object');
  });

  it.each(['../bad', 'abc123', '1', '0000001', 'éééééé'])('rejects invalid manifest file ID %s', (fileId) => {
    expect(() =>
      parseFileReviewDocument(
        JSON.stringify({
          version: 4,
          fileId,
          outcome: 'clean',
          findings: [],
          contextRequests: [],
        }),
      ),
    ).toThrow('fileId');
  });

  it.each([2, 3])('retains clean version-%i document compatibility', (version) => {
    expect(parseFileReviewDocument(JSON.stringify({ version, fileId: '000001', outcome: 'clean' }))).toMatchObject({
      version,
      findings: [],
      contextRequests: [],
    });
  });

  it('migrates a fenced version-2 candidate without inventing evidence or verification', () => {
    const raw = JSON.stringify({
      version: 2,
      fileId: '000001',
      outcome: 'findings',
      findings: [
        {
          category: 'correctness',
          classification: 'defect',
          severity: 'high',
          confidence: 0.9,
          side: 'RIGHT',
          startLine: 3,
          endLine: 3,
          evidence: 'return retry(request);',
          impact: 'Cancellation does not reach retried requests.',
          fix: 'Forward the signal.',
        },
      ],
    });
    expect(parseFileReviewDocument('```json\n' + raw + '\n```')).toMatchObject({
      version: 2,
      candidateIndices: [0],
      findings: [
        {
          dimensions: ['correctness'],
          supportingEvidence: [],
          graphReferences: [],
          impactPath: { status: 'unresolved', steps: [] },
          verification: { status: 'unverified' },
          remediationStatus: 'guidance',
        },
      ],
      contextRequests: [],
    });
  });

  it('bounds untrusted document bytes before parsing, including multibyte text', () => {
    const raw =
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'clean',
        findings: [],
        contextRequests: [],
      }) + ' '.repeat(1_048_576);
    expect(() => parseFileReviewDocument(raw)).toThrow('byte limit');
    const boundary = JSON.stringify({
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      findings: [],
      contextRequests: [],
    });
    expect(parseFileReviewDocument(boundary + ' '.repeat(1_048_576 - Buffer.byteLength(boundary)))).toMatchObject({
      outcome: 'clean',
    });
    const multibyte = JSON.stringify({
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      reason: 'é'.repeat(524_288),
      findings: [],
      contextRequests: [],
    });
    expect(() => parseFileReviewDocument(multibyte)).toThrow('byte limit');
  });

  it('parses a version-4 clean candidate without claiming source validation', () => {
    expect(
      parseFileReviewDocument(
        JSON.stringify({ version: 4, fileId: '000001', outcome: 'clean', findings: [], contextRequests: [] }),
      ),
    ).toEqual({
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      reason: undefined,
      findings: [],
      candidateIndices: [],
      rejectedCandidates: [],
      contextRequests: [],
    });
  });
});
