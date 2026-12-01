import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
import { afterEach, expect, it } from 'vitest';
import { parseWarmupReport } from '../review/warmup-report.ts';
import { claims, warmupFixture } from './warmup.fixture.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('does not turn model claims or discovered catalogs into required indexing readiness', async () => {
  const fixture = await warmupFixture({ required: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report).toMatchObject({
    version: 1,
    kind: 'warmup-diagnostics',
    gate: 'blocked',
    model: { status: 'valid' },
    indexing: { provider: 'gitnexus', ready: false, probe: { status: 'not-called' } },
    components: { gitnexus: { discovered: true, probe: { status: 'not-called' } } },
  });
});

it.each(['index', 'reuse'] as const)(
  'gates readiness on observed selected-provider probe, %s and relevant query',
  async (action) => {
    const fixture = await warmupFixture({
      required: true,
      action,
      calls: [
        'probe_cgc',
        'probe_gitnexus',
        'probe_sequential_thinking',
        'probe_context_mode',
        'index_probe',
        'index_prepare',
        'index_query',
      ],
    });
    cleanup.push(fixture.close);
    const report = await Effect.runPromise(fixture.run());
    expect(report).toMatchObject({
      gate: 'ready',
      identity: { ...fixture.identity, sourceDirectory: fixture.sourceDirectory },
      indexing: {
        provider: 'gitnexus',
        ready: true,
        action,
        persistence: 'shared',
        databasePath: null,
        probe: { status: 'success' },
        indexOrReuse: { status: 'success', connectionId: 'fixture', tool: action },
        query: { status: 'success' },
      },
    });
    expect(Object.values(report.components).map((component) => component.probe.status)).toEqual([
      'success',
      'success',
      'success',
      'success',
    ]);
  },
);

it('persists only validated redacted diagnostics bound to the captured revision', async () => {
  const secret = 'synthetic-selected-warmup-secret';
  const fixture = await warmupFixture({
    disabled: true,
    toolSecret: secret,
    candidate: { ...claims, summary: `Credential ${secret}` },
  });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  const artifact = await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8');
  expect(artifact).not.toContain(secret);
  expect(parseWarmupReport(JSON.parse(artifact))).toEqual(report);
  expect(report.model.claims?.summary).toBe('Credential [REDACTED]');
});

it('redacts extracted bearer values when trusted configuration supplies an authorization credential', async () => {
  const secret = 'synthetic-selected-bearer';
  const fixture = await warmupFixture({
    disabled: true,
    toolSecret: secret,
    redactionValues: [`Bearer ${secret}`],
    candidate: { ...claims, summary: secret },
  });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report.model.claims?.summary).toBe('[REDACTED]');
  expect(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')).not.toContain(secret);
});

it('persists invalid model output as a blocked diagnostic without keeping raw output', async () => {
  const fixture = await warmupFixture({ disabled: true, candidate: { ready: true, raw: 'untrusted' } });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    model: { status: 'invalid', claims: null },
  });
});

it('warns about optional failed component probes without reporting them as ready', async () => {
  const fixture = await warmupFixture({ disabled: true, calls: ['probe_context_mode'], toolError: true });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report).toMatchObject({
    gate: 'ready',
    components: { 'context-mode': { probe: { status: 'tool-error' } } },
    indexing: { mode: 'disabled', ready: false },
  });
  expect(report.warnings).toContain('context-mode: tool-error');
});

it('bounds discovery by the same absolute run deadline as model and tool work', async () => {
  const fixture = await warmupFixture({ hangDiscovery: true, budgetTimeoutMs: 300 });
  cleanup.push(fixture.close);
  await expect(Effect.runPromise(fixture.run())).rejects.toThrow('Budget deadline');
}, 1500);

it('rejects query readiness when its supporting file is absent from captured source', async () => {
  const fixture = await warmupFixture({
    required: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
    result: { matches: ['not-captured.ts'] },
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    indexing: { ready: false, query: { status: 'invalid' } },
  });
});

it('rejects unknown trusted request settings rather than silently accepting them', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  Object.assign(fixture.request, { unexpected: 'setting' });
  await expect(Effect.runPromise(fixture.run())).rejects.toThrow('Invalid warmup request');
  expect((await Effect.runPromise(fixture.budget.snapshot())).modelCalls).toBe(0);
});

it('records a safe failure code when a model response exposes its selected credential', async () => {
  const secret = 'synthetic-model-selected-secret';
  const fixture = await warmupFixture({ disabled: true, secret, candidate: { ...claims, summary: secret } });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    model: { status: 'failed', failure: 'credential-exposure', claims: null },
  });
  expect(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')).not.toContain(secret);
});

it('charges discovery to the same call and byte allowance used by the conversation', async () => {
  const fixture = await warmupFixture({ disabled: true });
  cleanup.push(fixture.close);
  await Effect.runPromise(fixture.run());
  expect(await Effect.runPromise(fixture.budget.snapshot())).toMatchObject({ modelCalls: 1, toolCalls: 1 });
});

it.each([
  { head: 'wrong-head' },
  { repository: 'wrong-repository' },
  { sourceDirectory: '/not-the-capture' },
  { matches: [] },
  { persistence: 'invented' },
])('blocks required indexing for invalid tool observations %j', async (result) => {
  const fixture = await warmupFixture({
    required: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
    result,
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({ gate: 'blocked', indexing: { ready: false } });
});

it('leaves persistence explicitly unknown when the selected tool does not report it', async () => {
  const fixture = await warmupFixture({
    calls: ['index_probe', 'index_prepare', 'index_query'],
    result: { persistence: undefined },
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'ready',
    indexing: { ready: true, persistence: 'unknown', databasePath: null },
  });
});

it('does not expose indexing operations when indexing is disabled', async () => {
  const fixture = await warmupFixture({ disabled: true, calls: ['index_prepare'] });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    indexing: { mode: 'disabled', ready: false },
  });
  expect((await Effect.runPromise(fixture.budget.snapshot())).toolCalls).toBe(1);
});

it('blocks required MCP failures even when a model completes valid diagnostic claims', async () => {
  const fixture = await warmupFixture({
    disabled: true,
    mcpRequired: true,
    calls: ['probe_context_mode'],
    toolError: true,
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    requiredCapabilityFailure: true,
    model: { status: 'valid' },
  });
});

it('cancels owned warmup work and never persists a ready report after interruption', async () => {
  const fixture = await warmupFixture({ hangDiscovery: true });
  cleanup.push(fixture.close);
  const controller = new AbortController();
  const run = Effect.runPromise(fixture.run(), { signal: controller.signal });
  const failure = run.then(
    () => undefined,
    (error: unknown) => error,
  );
  await fixture.discoveryStarted;
  controller.abort();
  expect(await failure).toBeInstanceOf(Error);
  expect((await Effect.runPromise(fixture.budget.snapshot())).cancelled).toBe(true);
  await expect(readFile(join(fixture.reviewDirectory, 'warmup.json'))).rejects.toThrow('ENOENT');
});

it.each([false, true])('reports missing selected indexing without fallback, required=%s', async (required) => {
  const fixture = await warmupFixture({ missingSession: true, required });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: required ? 'blocked' : 'ready',
    model: { status: 'valid' },
    indexing: { provider: 'gitnexus', ready: false },
  });
});
