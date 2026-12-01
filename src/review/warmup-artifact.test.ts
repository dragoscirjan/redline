import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { fileStat, memoryFs, MemoryHandle, unitBundle, unitSource } from '../mcp/memory-fs.fixture.ts';
import { readWarmupReport } from './warmup-artifact.ts';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const { memoryFs: boundary } = await import('../mcp/memory-fs.fixture.ts');
  return { ...fs, lstat: boundary.lstat, realpath: boundary.realpath, open: boundary.open };
});
beforeEach(() => memoryFs.reset());

const identity = { repository: 'synthetic', base: 'base', head: 'head', sourceDirectory: unitSource };
const absent = { status: 'not-configured', connectionId: null, tool: null, durationMs: 0 };
const report = {
  version: 1,
  kind: 'warmup-diagnostics',
  promptId: 'redline-warmup/v1',
  runId: 'short-read-test',
  identity,
  gate: 'blocked',
  requiredCapabilityFailure: false,
  model: { status: 'failed', claims: null, failure: 'execution-failed' },
  components: Object.fromEntries(
    ['cgc', 'gitnexus', 'sequential-thinking', 'context-mode'].map((id) => [id, { discovered: false, probe: absent }]),
  ),
  indexing: {
    mode: 'disabled',
    provider: null,
    required: false,
    ready: false,
    action: null,
    probe: absent,
    indexOrReuse: absent,
    query: absent,
    persistence: 'unknown',
    databasePath: null,
  },
  elapsedMs: 0,
  warnings: [],
};
const capture = {
  sourceDirectory: unitSource,
  reviewDirectory: unitBundle,
  contextSnapshot: { repository: 'synthetic', base: 'base', head: 'head' },
  dispose: async () => undefined,
};

function shortReads(data: Buffer): MemoryHandle {
  const handle = new MemoryHandle(data);
  const read = handle.read.getMockImplementation();
  if (read === undefined) throw new Error('Missing filesystem read fixture');
  handle.read.mockImplementation((buffer, offset, length, position) =>
    read(buffer, offset, Math.min(length, 31), position),
  );
  memoryFs.open.mockResolvedValue(handle);
  return handle;
}

it('reconstructs a valid artifact across short reads until EOF', async () => {
  const data = Buffer.from(JSON.stringify(report));
  memoryFs.put(join(unitBundle, 'warmup.json'), data);
  shortReads(data);
  expect(await readWarmupReport(capture)).toEqual(report);
});

it('enforces the cap across short reads even when stat understates the file size', async () => {
  const data = Buffer.from(JSON.stringify(report).padEnd(131073, ' '));
  const handle = shortReads(data);
  handle.stat.mockResolvedValue(fileStat(0));
  await expect(readWarmupReport(capture)).rejects.toThrow('Invalid warmup artifact size');
});
