import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
import { afterEach, expect, it, vi } from 'vitest';
import { parseWarmupReport } from '../review/warmup-report.ts';
import { claims, warmupFixture } from './warmup.fixture.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it.each([0, 1])('persists scoped warmup exhaustion after %s admitted operations', async (warmupMaxToolCalls) => {
  const fixture = await warmupFixture({ disabled: true, warmupMaxToolCalls, calls: ['probe_context_mode'] });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report).toMatchObject({
    gate: 'blocked',
    model: { status: 'failed', failure: 'warmup-tool-calls', claims: null },
  });
  expect(report.warnings).toContain(
    `Budget tool-calls: warmup allowance used ${warmupMaxToolCalls} of ${warmupMaxToolCalls}; requested 1`,
  );
  expect(Effect.runSync(fixture.budget.snapshot())).toMatchObject({ toolCalls: warmupMaxToolCalls, cancelled: false });
  expect(parseWarmupReport(JSON.parse(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')))).toEqual(
    report,
  );
});

it.each([8, 9])(
  'charges captured query witnesses to the same %s-operation warmup allowance',
  async (warmupMaxToolCalls) => {
    const fixture = await warmupFixture({
      required: true,
      warmupMaxToolCalls,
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
    expect(report.gate).toBe(warmupMaxToolCalls === 8 ? 'blocked' : 'ready');
    expect(report.indexing.ready).toBe(warmupMaxToolCalls === 9);
    expect(Effect.runSync(fixture.budget.snapshot()).toolCalls).toBe(warmupMaxToolCalls);
    expect(report.model.failure).toBe(warmupMaxToolCalls === 8 ? 'warmup-tool-calls' : null);
  },
);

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

it('observes and saves generic diagnostic components while preserving legacy report keys', async () => {
  const fixture = await warmupFixture({
    disabled: true,
    componentNames: ['private.fastcode'],
    calls: ['probe_private_fastcode'],
  });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report).toMatchObject({
    gate: 'ready',
    model: { status: 'valid', claims: { components: { 'private.fastcode': { available: true } } } },
    components: {
      'private.fastcode': { discovered: true, probe: { status: 'success', tool: 'probe' } },
      cgc: { discovered: false, probe: { status: 'not-configured' } },
      gitnexus: { discovered: false, probe: { status: 'not-configured' } },
      'sequential-thinking': { discovered: false, probe: { status: 'not-configured' } },
      'context-mode': { discovered: false, probe: { status: 'not-configured' } },
    },
  });
  expect(parseWarmupReport(JSON.parse(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')))).toEqual(
    report,
  );
});

it.each([true, false])(
  'retains all diagnostic statuses with bounded warnings when indexing disabled is %s',
  async (disabled) => {
    const labels = Array.from({ length: 29 }, (_, index) => `diagnostic-${index}-${'a'.repeat(110)}`);
    const fixture = await warmupFixture({ disabled, componentNames: labels, componentsConfigured: false });
    cleanup.push(fixture.close);
    const report = await Effect.runPromise(fixture.run());
    expect(report.gate).toBe('ready');
    expect(report.model.status).toBe('valid');
    expect(Object.keys(report.components)).toHaveLength(33);
    for (const label of [...labels, 'cgc', 'gitnexus', 'sequential-thinking', 'context-mode'])
      expect(report.components[label]).toMatchObject({ discovered: false, probe: { status: 'not-configured' } });
    expect(report.warnings.length).toBeLessThanOrEqual(32);
    expect(report.warnings.every((warning) => warning.length <= 512)).toBe(true);
    expect(report.warnings).toContain('Component probes: 33 not-configured. See components for individual statuses.');
    expect(report.warnings).toContain(
      'MCP tools are not sandboxed by Redline and may access files, processes and networks. Approve their access before connecting.',
    );
    expect(report.warnings.includes('Selected indexing is not ready.')).toBe(!disabled);
    expect(parseWarmupReport(JSON.parse(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')))).toEqual(
      report,
    );
  },
);

it.each([
  ['a'.repeat(58), `probe_${'a'.repeat(58)}`],
  ['a'.repeat(59), 'probe_111bb261277afd65f0744b247cd3e47d386d71563d0ed995517807d5eb'],
  ['a'.repeat(128), 'probe_6836cf13bac400e9105071cd6af47084dfacad4e5e302c94bfed24e013'],
])('dispatches bounded native probe aliases for a component label of length %s', async (label, alias) => {
  const fixture = await warmupFixture({ disabled: true, componentNames: [label], calls: [alias] });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'ready',
    components: { [label]: { discovered: true, probe: { status: 'success', tool: 'probe' } } },
  });
});

it('observes and saves readiness for a generic configured indexing provider', async () => {
  const fixture = await warmupFixture({
    provider: 'private.fastcode',
    required: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
  });
  cleanup.push(fixture.close);
  const report = await Effect.runPromise(fixture.run());
  expect(report).toMatchObject({
    gate: 'ready',
    indexing: { provider: 'private.fastcode', required: true, ready: true, action: 'index' },
  });
  expect(parseWarmupReport(JSON.parse(await readFile(join(fixture.reviewDirectory, 'warmup.json'), 'utf8')))).toEqual(
    report,
  );
});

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

it.each([null, { ready: true, raw: 'untrusted' }])(
  'persists invalid model output %j without keeping raw output',
  async (candidate) => {
    const fixture = await warmupFixture({ disabled: true, candidate });
    cleanup.push(fixture.close);
    expect(await Effect.runPromise(fixture.run())).toMatchObject({
      gate: 'blocked',
      model: { status: 'invalid', claims: null },
    });
  },
);

it.each([['gitnexus'], ['cgc'], null, 1, {}])(
  'rejects non-string provider %j before diagnostic work',
  async (provider) => {
    const fixture = await warmupFixture();
    cleanup.push(fixture.close);
    Object.assign(fixture.request.indexing, { provider });
    await expect(Effect.runPromise(fixture.run())).rejects.toThrow('Invalid warmup request');
    expect(await Effect.runPromise(fixture.budget.snapshot())).toMatchObject({ modelCalls: 0, toolCalls: 0 });
  },
);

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
  const fixture = await warmupFixture({ hangDiscovery: true, budgetTimeoutMs: 10000 });
  cleanup.push(fixture.close);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const controller = new AbortController();
  const run = Effect.runPromise(fixture.run(), { signal: controller.signal });
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  try {
    await Promise.race([
      fixture.discoveryStarted,
      run.then(() => {
        throw new Error('Warmup completed before discovery');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(10000);
    await expect(run).rejects.toThrow('Budget deadline');
  } finally {
    controller.abort();
    await settled;
    vi.useRealTimers();
  }
});

it('rejects query readiness when its supporting file is absent from captured source', async () => {
  const fixture = await warmupFixture({
    provider: 'private.fastcode',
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

it.each([
  { stage: 'index', field: 'repository', value: 'another-repository' },
  { stage: 'index', field: 'head', value: 'a'.repeat(40) },
  { stage: 'index', field: 'sourceDirectory', value: '/stale-capture' },
  { stage: 'query', field: 'repository', value: 'another-repository' },
  { stage: 'query', field: 'head', value: 'a'.repeat(40) },
  { stage: 'query', field: 'sourceDirectory', value: '/stale-capture' },
])('rejects generic-provider $stage evidence with mismatched $field', async ({ stage, field, value }) => {
  const fixture = await warmupFixture({
    provider: 'private.fastcode',
    required: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
    results: { [stage]: { [field]: value } },
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    model: { status: 'valid' },
    indexing: {
      provider: 'private.fastcode',
      ready: false,
      ...(stage === 'index'
        ? { action: null, indexOrReuse: { status: 'invalid' }, query: { status: 'not-called' } }
        : { action: 'index', indexOrReuse: { status: 'success' }, query: { status: 'invalid' } }),
    },
  });
});

it.each([false, true])('preserves validated metadata after invalid query evidence, required=%s', async (required) => {
  const fixture = await warmupFixture({
    required,
    calls: ['index_probe', 'index_prepare', 'index_query'],
    results: {
      index: { persistence: 'shared', databasePath: '/trusted/prepared' },
      query: { matches: ['not-captured.ts'], persistence: 'session-only', databasePath: '/unverified/query' },
    },
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: required ? 'blocked' : 'ready',
    model: { status: 'valid' },
    indexing: {
      ready: false,
      action: 'index',
      persistence: 'shared',
      databasePath: '/trusted/prepared',
      query: { status: 'invalid' },
    },
  });
});

it.each([['shared'], null, 1, {}])(
  'rejects non-string persistence %j without publishing prepare metadata',
  async (persistence) => {
    const fixture = await warmupFixture({
      required: true,
      calls: ['index_probe', 'index_prepare'],
      results: { index: { action: 'reuse', persistence, databasePath: '/unvalidated' } },
    });
    cleanup.push(fixture.close);
    expect(await Effect.runPromise(fixture.run())).toMatchObject({
      gate: 'blocked',
      model: { status: 'valid' },
      indexing: {
        ready: false,
        action: null,
        persistence: 'unknown',
        databasePath: null,
        indexOrReuse: { status: 'invalid' },
        query: { status: 'not-called' },
      },
    });
  },
);

it('retains known preparation metadata when a valid query omits those fields', async () => {
  const fixture = await warmupFixture({
    calls: ['index_probe', 'index_prepare', 'index_query'],
    results: {
      index: { persistence: 'shared', databasePath: '/trusted/prepared' },
      query: { persistence: undefined, databasePath: undefined },
    },
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'ready',
    indexing: {
      ready: true,
      persistence: 'shared',
      databasePath: '/trusted/prepared',
      query: { status: 'success' },
    },
  });
});

it.each([false, true])('keeps dependent stages uncalled after a failed probe, required=%s', async (required) => {
  const fixture = await warmupFixture({
    provider: 'private.fastcode',
    required,
    toolError: true,
    calls: ['index_probe', 'index_prepare', 'index_query'],
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: required ? 'blocked' : 'ready',
    model: { status: 'valid' },
    indexing: {
      ready: false,
      probe: { status: 'tool-error' },
      indexOrReuse: { status: 'not-called' },
      query: { status: 'not-called' },
    },
  });
});

it('lets the model finish diagnostics after an invalid optional component observation', async () => {
  const fixture = await warmupFixture({ disabled: true, calls: ['probe_context_mode'] });
  cleanup.push(fixture.close);
  const component = fixture.request.components['context-mode'];
  if (component == null) throw new Error('Missing component fixture');
  Object.assign(component.resultSchema, {
    properties: { available: { type: 'boolean' } },
    required: ['available'],
  });
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'ready',
    model: { status: 'valid' },
    components: { 'context-mode': { probe: { status: 'invalid' } } },
  });
});

it('does not recover warmup tool exhaustion as an optional observation warning', async () => {
  const fixture = await warmupFixture({
    warmupMaxToolCalls: 4,
    calls: ['index_probe', 'index_prepare', 'index_query'],
  });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    model: { status: 'failed' },
    indexing: { ready: false, query: { status: 'failed' } },
  });
  expect(await Effect.runPromise(fixture.budget.snapshot())).toMatchObject({ modelCalls: 3, toolCalls: 4 });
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

it.each(['synthetic-repository', 'b'.repeat(40), 'redline-warmup-'])(
  'rejects credential overlap with capture identity before diagnostic work, %s',
  async (toolSecret) => {
    const fixture = await warmupFixture({ toolSecret });
    cleanup.push(fixture.close);
    await expect(Effect.runPromise(fixture.run())).rejects.toThrow(
      'Warmup capture identity cannot be persisted safely',
    );
    expect(await Effect.runPromise(fixture.budget.snapshot())).toMatchObject({ modelCalls: 0, toolCalls: 0 });
    await expect(readFile(join(fixture.reviewDirectory, 'warmup.json'))).rejects.toThrow('ENOENT');
  },
);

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

it('does not discover an unused optional connection when no tool calls are allowed', async () => {
  const fixture = await warmupFixture({ disabled: true, warmupMaxToolCalls: 0 });
  cleanup.push(fixture.close);
  fixture.request.components = {};
  expect(await Effect.runPromise(fixture.run())).toMatchObject({ gate: 'ready', model: { status: 'valid' } });
  expect((await Effect.runPromise(fixture.budget.snapshot())).toolCalls).toBe(0);
});

it('still discovers required connections without configured warmup operations', async () => {
  const fixture = await warmupFixture({ disabled: true, warmupMaxToolCalls: 0, mcpRequired: true });
  cleanup.push(fixture.close);
  fixture.request.components = {};
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: 'blocked',
    model: { status: 'failed', failure: 'warmup-tool-calls' },
    warnings: expect.arrayContaining([expect.stringContaining('warmup allowance used 0 of 0')]),
  });
  expect(await Effect.runPromise(fixture.budget.snapshot())).toMatchObject({ modelCalls: 0, toolCalls: 0 });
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
  try {
    await Promise.race([
      fixture.discoveryStarted,
      run.then(() => {
        throw new Error('Warmup completed before discovery');
      }),
    ]);
    controller.abort();
    expect(await failure).toBeInstanceOf(Error);
    expect((await Effect.runPromise(fixture.budget.snapshot())).cancelled).toBe(true);
    await expect(readFile(join(fixture.reviewDirectory, 'warmup.json'))).rejects.toThrow('ENOENT');
  } finally {
    controller.abort();
    await failure;
  }
});

it.each([false, true])('reports missing selected indexing without fallback, required=%s', async (required) => {
  const fixture = await warmupFixture({ provider: 'private.fastcode', missingSession: true, required });
  cleanup.push(fixture.close);
  expect(await Effect.runPromise(fixture.run())).toMatchObject({
    gate: required ? 'blocked' : 'ready',
    model: { status: 'valid' },
    indexing: { provider: 'private.fastcode', ready: false },
  });
});
