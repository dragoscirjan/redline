import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { link, lstat, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, expect, it } from 'vitest';
import { openExperiment, type Authorization, type ProbeResult } from './recovery.ts';

const identity = { capture: 'capture-a', configuration: 'config-a', policy: 'policy-a' };
const releases: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const release of releases.splice(0).reverse()) await release();
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'redline-durable-'));
  releases.push(() => rm(directory, { recursive: true, force: true }));
  const calls: { step: string | undefined; key: string | undefined }[] = [];
  let hold = false;
  let redirect: string | undefined;
  let reached = (): void => {};
  let disconnected = (): void => {};
  const disconnectedSecond = new Promise<void>(resolve => { disconnected = resolve; });
  const server = createServer((request, response) => {
    request.resume();
    calls.push({ step: request.headers['x-probe-step']?.toString(), key: request.headers['idempotency-key']?.toString() });
    if (redirect !== undefined) { response.writeHead(302, { location: redirect }); response.end(); return; }
    if (hold && calls.length === 2) { response.once('close', disconnected); reached(); }
    else response.end('ok');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  releases.push(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Fixture did not bind');
  const authorization: Authorization = {
    version: 1, identity, endpoint: `http://127.0.0.1:${address.port}/probe`,
    replay: 'safe', maxAttempts: 3, deadline: Date.now() + 20_000,
  };
  return { directory, calls, authorization, disconnectedSecond, redirectTo: (endpoint: string) => { redirect = endpoint; }, holdSecond: () => {
    hold = true;
    return new Promise<void>(resolve => { reached = resolve; });
  }, release: () => { hold = false; } };
}

function worker(directory: string, authorization: Authorization, start: boolean) {
  const child = fork(fileURLToPath(new URL('./worker.fixture.ts', import.meta.url)), [], {
    execArgv: ['--experimental-strip-types'], silent: true,
    env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, SystemRoot: process.env.SystemRoot },
  });
  const exited = once(child, 'exit');
  let diagnostics = '';
  child.stderr?.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-4096); });
  child.stdout?.resume();
  const result = new Promise<unknown>((resolve, reject) => {
    child.on('message', message => resolve(message));
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Worker exited ${code} before a result: ${diagnostics}`)));
  });
  // The test may intentionally kill the process before receiving a result.
  void result.catch(() => {});
  releases.push(async () => { if (child.exitCode === null && child.signalCode === null) { const ended = once(child, 'exit'); child.kill('SIGKILL'); await ended; } });
  child.send({ directory, identity: authorization.identity, ...(start ? { start: authorization } : {}) });
  return { child, result, exited };
}

async function kill(child: ChildProcess) {
  const ended = once(child, 'exit');
  child.kill('SIGKILL');
  await ended;
}

it('reopens a completed probe without repeating committed tool work', async () => {
  const f = await fixture();
  const first = worker(f.directory, f.authorization, true);
  const expected: ProbeResult = { status: 'completed', attempts: 2, completedSteps: 2 };
  expect(await first.result).toEqual(expected);
  await first.exited;
  const resumed = await openExperiment({ directory: f.directory, identity });
  try {
    expect(await resumed.run()).toEqual(expected);
    expect(f.calls.map(call => call.step)).toEqual(['0', '1']);
  } finally { await resumed.close(); }
});

it('recovers after SIGKILL, charges the replay, and does not repeat the committed first step', async () => {
  const f = await fixture();
  const blocked = f.holdSecond();
  const first = worker(f.directory, f.authorization, true);
  await blocked;
  await kill(first.child);
  f.release();
  const resumed = worker(f.directory, f.authorization, false);
  expect(await resumed.result).toEqual({ status: 'completed', attempts: 3, completedSteps: 2 });
  expect(f.calls.map(call => call.step)).toEqual(['0', '1', '1']);
  expect(f.calls[1]?.key).toBe(f.calls[2]?.key);
});

it('does not replay an unsafe interrupted effect', async () => {
  const f = await fixture();
  const authorization: Authorization = { ...f.authorization, replay: 'unsafe' };
  const blocked = f.holdSecond();
  const first = worker(f.directory, authorization, true);
  await blocked;
  await kill(first.child);
  f.release();
  const resumed = worker(f.directory, authorization, false);
  expect(await resumed.result).toEqual({ status: 'interrupted', attempts: 2, completedSteps: 1 });
  expect(f.calls).toHaveLength(2);
});

it('retains the original deadline after process death', async () => {
  const f = await fixture();
  const authorization: Authorization = { ...f.authorization, deadline: Date.now() + 3_000 };
  const blocked = f.holdSecond();
  const first = worker(f.directory, authorization, true);
  await blocked;
  await kill(first.child);
  await delay(Math.max(0, authorization.deadline - Date.now()) + 5);
  f.release();
  const resumed = worker(f.directory, authorization, false);
  expect(await resumed.result).toEqual({ status: 'expired', attempts: 2, completedSteps: 1 });
  expect(f.calls).toHaveLength(2);
});

it('persists cancellation and closes an active loopback request', async () => {
  const f = await fixture();
  const blocked = f.holdSecond();
  const probe = await openExperiment({ directory: f.directory, identity, start: f.authorization });
  const expected: ProbeResult = { status: 'cancelled', attempts: 2, completedSteps: 1 };
  try {
    const running = probe.run();
    await blocked;
    await probe.cancel();
    expect(await running).toEqual(expected);
    await f.disconnectedSecond;
  } finally { await probe.close(); }
  const resumed = await openExperiment({ directory: f.directory, identity });
  try { expect(await resumed.run()).toEqual(expected); } finally { await resumed.close(); }
  expect(f.calls).toHaveLength(2);
});

it.each(['capture', 'configuration', 'policy'] as const)('rejects changed %s identity before resuming tool work', async field => {
  const f = await fixture();
  const blocked = f.holdSecond();
  const first = worker(f.directory, f.authorization, true);
  await blocked;
  await kill(first.child);
  await expect(openExperiment({ directory: f.directory, identity: { ...identity, [field]: 'changed' } })).rejects.toThrow('identity mismatch');
  expect(f.calls).toHaveLength(2);
});

it('aborts an active request when the original deadline expires', async () => {
  const f = await fixture();
  const blocked = f.holdSecond();
  const start = { ...f.authorization, deadline: Date.now() + 1_000 };
  const probe = await openExperiment({ directory: f.directory, identity, start });
  try {
    const running = probe.run();
    await blocked;
    expect(await running).toEqual({ status: 'expired', attempts: 2, completedSteps: 1 });
    await f.disconnectedSecond;
    expect(f.calls).toHaveLength(2);
  } finally { await probe.close(); }
});

it.each([
  ['endpoint', 'https://example.invalid/probe'],
  ['endpoint', 'http://fixture-token@127.0.0.1:80/probe'],
  ['endpoint', 'http://127.0.0.1:80/probe?token=fixture-token'],
  ['replay', 'unknown'], ['version', 2], ['maxAttempts', 5], ['credentials', 'fixture-token'],
])('rejects invalid %s authorization before persisting it', async (field, value) => {
  const f = await fixture();
  const start = structuredClone(f.authorization);
  Reflect.set(start, field, value);
  await expect(openExperiment({ directory: f.directory, identity, start })).rejects.toThrow();
  await expect(lstat(join(f.directory, 'session.sqlite'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(f.calls).toHaveLength(0);
});

it('refuses redirects and preserves a failed result without a new request', async () => {
  const f = await fixture();
  const destination = await fixture();
  f.redirectTo(destination.authorization.endpoint);
  const probe = await openExperiment({ directory: f.directory, identity, start: f.authorization });
  const expected: ProbeResult = { status: 'failed', attempts: 1, completedSteps: 0 };
  try { expect(await probe.run()).toEqual(expected); } finally { await probe.close(); }
  const resumed = await openExperiment({ directory: f.directory, identity });
  try { expect(await resumed.run()).toEqual(expected); } finally { await resumed.close(); }
  expect(f.calls).toHaveLength(1);
  expect(destination.calls).toHaveLength(0);
});

it('bounds new run authorization to one minute', async () => {
  const f = await fixture();
  await expect(openExperiment({ directory: f.directory, identity, start: { ...f.authorization, deadline: Date.now() + 120_000 } })).rejects.toThrow('deadline');
  expect(f.calls).toHaveLength(0);
});

it.each([['symbolic', symlink], ['hard', link]] as const)('refuses %s storage aliases before opening them', async (_kind, createAlias) => {
  const f = await fixture();
  const target = join(f.directory, 'outside.sqlite');
  await writeFile(target, 'untouched');
  await createAlias(target, join(f.directory, 'session.sqlite'));
  await expect(openExperiment({ directory: f.directory, identity, start: f.authorization })).rejects.toThrow('storage');
  expect(await readFile(target, 'utf8')).toBe('untouched');
});

it('refuses oversized storage before opening it', async () => {
  const f = await fixture();
  await writeFile(join(f.directory, 'session.sqlite'), Buffer.alloc(4 * 1024 * 1024 + 1));
  await expect(openExperiment({ directory: f.directory, identity, start: f.authorization })).rejects.toThrow('storage');
});

it('does not reset an exhausted attempt budget after a crash', async () => {
  const f = await fixture();
  const authorization: Authorization = { ...f.authorization, maxAttempts: 2 };
  const blocked = f.holdSecond();
  const first = worker(f.directory, authorization, true);
  await blocked;
  await kill(first.child);
  f.release();
  const resumed = worker(f.directory, authorization, false);
  expect(await resumed.result).toEqual({ status: 'exhausted', attempts: 2, completedSteps: 1 });
  expect(f.calls).toHaveLength(2);
});
