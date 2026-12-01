import { join } from 'node:path';
import { Effect } from 'effect';
import { expect, it, vi } from 'vitest';
import { warmupFixture } from './warmup.fixture.ts';

const filesystem = vi.hoisted(() => ({
  beforeOpen: undefined as ((path: unknown) => Promise<void>) | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      await filesystem.beforeOpen?.(args[0]);
      return fs.open(...args);
    },
  };
});

it('never commits query success or metadata when its captured-source witness times out', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const fixture = await warmupFixture({
    calls: ['index_probe', 'index_prepare', 'index_query'],
    results: {
      index: { persistence: 'shared', databasePath: '/trusted/prepared' },
      query: { persistence: 'session-only', databasePath: '/unverified/query' },
    },
  });
  let signalEntered: () => void = () => undefined;
  let releaseRead: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    signalEntered = resolve;
  });
  const release = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  filesystem.beforeOpen = async (path) => {
    if (path === join(fixture.sourceDirectory, 'example.ts')) {
      signalEntered();
      await release;
    }
  };
  const controller = new AbortController();
  const run = Effect.runPromise(fixture.run(), { signal: controller.signal });
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  try {
    await Promise.race([
      entered,
      run.then(() => {
        throw new Error('Warmup completed before witness entry');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(fixture.request.controls.limits.toolTimeoutMs);
    expect(await run).toMatchObject({
      gate: 'blocked',
      model: { status: 'failed' },
      indexing: {
        ready: false,
        persistence: 'shared',
        databasePath: '/trusted/prepared',
        query: { status: 'failed' },
      },
    });
  } finally {
    controller.abort();
    releaseRead();
    filesystem.beforeOpen = undefined;
    await settled;
    await fixture.close();
    vi.useRealTimers();
  }
});
