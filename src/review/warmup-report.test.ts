import { expect, it } from 'vitest';
import { parseWarmupReport, type OperationObservation } from './warmup-report.ts';

const absent: OperationObservation = { status: 'not-configured', connectionId: null, tool: null, durationMs: 0 };
const observed: OperationObservation = {
  status: 'success',
  connectionId: 'private-index',
  tool: 'observe',
  durationMs: 1,
};
const legacyComponents = ['cgc', 'gitnexus', 'sequential-thinking', 'context-mode'];
function savedReport(provider: string) {
  return {
    version: 1,
    kind: 'warmup-diagnostics',
    promptId: 'redline-warmup/v1',
    runId: 'saved-report',
    identity: { repository: 'synthetic', base: 'base', head: 'head', sourceDirectory: '/captured/source' },
    gate: 'ready',
    requiredCapabilityFailure: false,
    model: {
      status: 'valid',
      failure: null,
      claims: {
        summary: 'Synthetic saved claims.',
        components: Object.fromEntries(legacyComponents.map((id) => [id, { available: false, detail: 'Absent.' }])),
      },
    },
    components: Object.fromEntries(legacyComponents.map((id) => [id, { discovered: false, probe: absent }])),
    indexing: {
      mode: 'selected',
      provider,
      required: true,
      ready: true,
      action: 'reuse',
      probe: { ...observed },
      indexOrReuse: { ...observed },
      query: { ...observed },
      persistence: 'unknown',
      databasePath: null,
    },
    elapsedMs: 3,
    warnings: [],
  };
}

it.each(['cgc', 'gitnexus'])('reads saved version-1 %s reports without migration', (provider) => {
  const saved = savedReport(provider);
  expect(parseWarmupReport(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
});

it('reads generic provider and diagnostic labels from saved version-1 reports', () => {
  const saved = savedReport('private.fastcode');
  saved.components['private.fastcode'] = { discovered: true, probe: observed };
  saved.model.claims.components['private.fastcode'] = { available: true, detail: 'Claimed available.' };
  expect(parseWarmupReport(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
});

it.each(['', 'with space', 'path/name', 'a'.repeat(129)])('rejects invalid saved identity labels %j', (label) => {
  expect(() => parseWarmupReport(savedReport(label))).toThrow();
  const saved = savedReport('private.fastcode');
  saved.components[label] = { discovered: false, probe: absent };
  expect(() => parseWarmupReport(saved)).toThrow();
});

it('does not let a generic provider bypass saved report readiness consistency', () => {
  const saved = savedReport('private.fastcode');
  Object.assign(saved.indexing.query, { status: 'not-called' });
  expect(() => parseWarmupReport(saved)).toThrow('Inconsistent warmup report');
});
