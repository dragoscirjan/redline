import { expect, it } from 'vitest';
import { parseImpactCandidate, validateImpact } from './impact.ts';
import type { AuthoritativeReviewContext } from './types.ts';
const context: AuthoritativeReviewContext = {
  file: { id: '000001', oldPath: 'run.ts', newPath: 'run.ts', reviewed: true, binary: false },
  diff: '',
  findingScope: 'defects',
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  sources: [{ revision: 'b'.repeat(40), path: 'caller.ts', text: 'retry();\n' }],
};
const impact = {
  status: 'checked' as const,
  changedSymbols: ['retry'],
  callers: [
    {
      role: 'caller-assumption' as const,
      revision: context.head,
      path: 'caller.ts',
      startLine: 1,
      endLine: 1,
      evidence: 'retry();',
    },
  ],
  summary: 'Checked captured caller.',
  limitation: '',
};
it('downgrades a checked indexed-impact claim without a successful per-file selected query', () => {
  expect(validateImpact(impact, context, true, false)).toMatchObject({ status: 'partial', indexQueryObserved: false });
  expect(validateImpact(impact, context, true, true)).toMatchObject({ status: 'checked', indexQueryObserved: true });
  expect(validateImpact(impact, context, false, false)).toMatchObject({ status: 'checked', indexQueryObserved: false });
});
it('records unavailable selected indexing without downgrading disabled source-only checking', () => {
  expect(validateImpact(impact, context, false, false, true)).toMatchObject({
    status: 'partial',
    indexQueryObserved: false,
    limitation:
      'The selected indexer was unavailable. Captured-source analysis does not establish indexed caller coverage.',
  });
  expect(validateImpact(impact, context, false, false)).toMatchObject({ status: 'checked', limitation: '' });
});

it('keeps existing impact metadata separate from the unchanged v4 finding document', () => {
  const parsed = parseImpactCandidate({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    findings: [],
    contextRequests: [],
    impactAnalysis: impact,
  });
  expect(parsed.document).toMatchObject({ version: 4, outcome: 'clean', findings: [] });
  expect(parsed.document).not.toHaveProperty('impactAnalysis');
});
it.each([
  { ...impact, status: 'partial', limitation: '' },
  { ...impact, status: 'not-applicable' },
  { ...impact, indexQueryObserved: true },
  { ...impact, changedSymbols: Array(33).fill('retry') },
])('rejects invalid impact shape or self-attested query observations %#', (value) => {
  expect(() =>
    parseImpactCandidate({
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      findings: [],
      contextRequests: [],
      impactAnalysis: value,
    }),
  ).toThrow();
});
it('requires byte-identical captured-head caller evidence', () => {
  expect(() =>
    validateImpact({ ...impact, callers: [{ ...impact.callers[0]!, revision: context.base }] }, context, false, false),
  ).toThrow('head');
  expect(() =>
    validateImpact({ ...impact, callers: [{ ...impact.callers[0]!, evidence: 'invented' }] }, context, false, false),
  ).toThrow('captured source');
});
