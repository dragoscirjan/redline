import { getEventListeners } from 'node:events';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { Deferred, Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callCapturedTool, type CapturedToolCall } from './captured-source.ts';
import { ToolAllowance } from './contracts.ts';
import {
  directoryEntry,
  fileStat,
  memoryDirectory,
  memoryFs,
  MemoryHandle,
  unitBundle,
  unitSource,
} from './memory-fs.fixture.ts';

vi.mock('node:fs/promises', async () => {
  const { memoryFs: fs } = await import('./memory-fs.fixture.ts');
  return { lstat: fs.lstat, open: fs.open, opendir: fs.opendir, realpath: fs.realpath };
});
beforeEach(() => memoryFs.reset());
const capture = { sourceDirectory: unitSource, reviewDirectory: unitBundle, dispose: async () => undefined };
const call = (request: CapturedToolCall, allowance = new ToolAllowance(), signal = new AbortController().signal) =>
  Effect.runPromise(callCapturedTool(capture, request, allowance, signal), { signal });
const read = { name: 'read_file', arguments: { path: 'example.ts', startLine: 1, endLine: 2 } } as const;
const list = { name: 'list_files', arguments: { prefix: '', limit: 1 } } as const;

describe('captured-source module, unit with in-memory filesystem boundary', () => {
  it('defers access until execution and closes a fresh handle per invocation', async () => {
    const program = callCapturedTool(capture, read, new ToolAllowance(), new AbortController().signal);
    expect(memoryFs.open).not.toHaveBeenCalled();
    await Effect.runPromise(program);
    await Effect.runPromise(program);
    expect(memoryFs.handles).toHaveLength(2);
    for (const handle of memoryFs.handles) expect(handle.close).toHaveBeenCalledOnce();
  });
  it('reads exact source lines and closes the file handle', async () => {
    expect(await call(read)).toEqual({
      path: 'example.ts',
      startLine: 1,
      endLine: 2,
      text: 'first\r\nsecond needle\n',
      complete: true,
      citationLines: [
        { line: 1, evidence: 'first\r' },
        { line: 2, evidence: 'second needle' },
      ],
      citationLinesTruncated: false,
    });
    expect(memoryFs.open).toHaveBeenCalledWith(
      join(unitSource, 'example.ts'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    expect(memoryFs.handles[0]?.close).toHaveBeenCalledOnce();
  });
  it('preserves a UTF-8 BOM in exact reads and literal search', async () => {
    memoryFs.put(join(unitSource, 'bom.ts'), '\uFEFFfirst\n');
    expect(await call({ name: 'read_file', arguments: { path: 'bom.ts', startLine: 1, endLine: 1 } })).toMatchObject({
      text: '\uFEFFfirst\n',
      complete: true,
    });
    expect(await call({ name: 'search', arguments: { query: '\uFEFF', limit: 10 } })).toMatchObject({
      matches: [{ path: 'bom.ts', line: 1, text: '\uFEFFfirst\n' }],
      complete: true,
    });
  });
  it('handles empty files and EOF without fabricating a newline', async () => {
    memoryFs.put(join(unitSource, 'empty'), '');
    expect(await call({ name: 'read_file', arguments: { path: 'empty', startLine: 1, endLine: 1 } })).toMatchObject({
      text: '',
      endLine: 0,
    });
    expect(
      await call({ name: 'read_file', arguments: { path: 'example.ts', startLine: 3, endLine: 1000 } }),
    ).toMatchObject({ text: 'third needle', endLine: 3 });
  });
  it.each(['../outside', '/outside', './example.ts', 'nested/../example.ts', 'nested\\other.ts', ''])(
    'rejects unsafe paths before opening files: %s',
    async (path) => {
      await expect(call({ name: 'read_file', arguments: { path, startLine: 1, endLine: 1 } })).rejects.toThrow(
        'invalid-path',
      );
      expect(memoryFs.open).not.toHaveBeenCalled();
    },
  );
  it.each([
    { startLine: 0, endLine: 1 },
    { startLine: 2, endLine: 1 },
    { startLine: 1, endLine: Number.MAX_SAFE_INTEGER + 1 },
    { startLine: 9, endLine: 9 },
  ])('rejects invalid line ranges: %j', async (range) => {
    await expect(call({ name: 'read_file', arguments: { path: 'example.ts', ...range } })).rejects.toThrow('MCP');
  });
  it('rejects symlink roots and parent directories before opening a target', async () => {
    memoryFs.realpath.mockResolvedValueOnce('/different-root');
    await expect(call(read)).rejects.toThrow('symlink-denied');
    memoryFs.realpath.mockImplementation(async (path) => path);
    memoryFs.links.add(join(unitSource, 'nested'));
    await expect(
      call({ name: 'read_file', arguments: { path: 'nested/other.ts', startLine: 1, endLine: 1 } }),
    ).rejects.toThrow('symlink-denied');
    expect(memoryFs.open).not.toHaveBeenCalled();
  });
  it('rejects a changing file and closes its handle on failure', async () => {
    const handle = new MemoryHandle(Buffer.from('one\n'));
    handle.stat.mockResolvedValueOnce(fileStat(4)).mockResolvedValueOnce(fileStat(4, 1));
    memoryFs.open.mockResolvedValueOnce(handle);
    await expect(call(read)).rejects.toThrow('capture-changed');
    expect(handle.close).toHaveBeenCalledOnce();
  });
  it('closes the handle when a read fails', async () => {
    const handle = new MemoryHandle(Buffer.from('one\n'));
    handle.read.mockRejectedValueOnce(new Error('disk failure'));
    memoryFs.open.mockResolvedValueOnce(handle);
    await expect(call(read)).rejects.toThrow('disk failure');
    expect(handle.close).toHaveBeenCalledOnce();
  });
  it('interrupts a pending open and closes its late handle without reading it', async () => {
    const controller = new AbortController();
    const opened = Effect.runSync(Deferred.make<MemoryHandle>());
    const started = Effect.runSync(Deferred.make<void>());
    const handle = new MemoryHandle(Buffer.from('late'));
    memoryFs.open.mockImplementationOnce(() => {
      Effect.runSync(Deferred.succeed(started, undefined));
      return Effect.runPromise(Deferred.await(opened));
    });
    const result = call(read, new ToolAllowance(), controller.signal);
    await Effect.runPromise(Deferred.await(started));
    controller.abort();
    try {
      await expect(result).rejects.toThrow();
    } finally {
      Effect.runSync(Deferred.succeed(opened, handle));
    }
    await vi.waitFor(() => expect(handle.close).toHaveBeenCalledOnce());
    expect(handle.read).not.toHaveBeenCalled();
  });

  it.each(['interruption', 'deadline'])('closes a late directory without reading it after %s', async (cause) => {
    const cancellation = new AbortController();
    const deadline = new AbortController();
    const expired = new Error('call deadline');
    const started = Effect.runSync(Deferred.make<void>());
    const directory = { read: vi.fn(async () => null), close: vi.fn(async () => undefined) };
    const opened = Effect.runSync(Deferred.make<typeof directory>());
    memoryFs.opendir.mockImplementationOnce(() => {
      Effect.runSync(Deferred.succeed(started, undefined));
      return Effect.runPromise(Deferred.await(opened));
    });
    const result = Effect.runPromise(callCapturedTool(capture, list, new ToolAllowance(), deadline.signal), {
      signal: cancellation.signal,
    });
    await Effect.runPromise(Deferred.await(started));
    try {
      if (cause === 'deadline') deadline.abort(expired);
      else cancellation.abort();
      await expect(result).rejects.toThrow(cause === 'deadline' ? expired : undefined);
    } finally {
      Effect.runSync(Deferred.succeed(opened, directory));
    }
    await vi.waitFor(() => expect(directory.close).toHaveBeenCalledOnce());
    expect(directory.read).not.toHaveBeenCalled();
    expect(getEventListeners(deadline.signal, 'abort')).toHaveLength(0);
  });

  it('preserves directory open errors and releases the deadline listener', async () => {
    const { signal } = new AbortController();
    const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    memoryFs.opendir.mockRejectedValueOnce(denied);
    await expect(Effect.runPromise(callCapturedTool(capture, list, new ToolAllowance(), signal))).rejects.toBe(denied);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('releases a handle when cancellation happens during a read', async () => {
    const controller = new AbortController();
    const handle = new MemoryHandle(Buffer.from('one\n'));
    handle.read.mockImplementationOnce(async (buffer, offset) => {
      buffer[offset] = 111;
      controller.abort();
      return { bytesRead: 1 };
    });
    memoryFs.open.mockResolvedValueOnce(handle);
    await expect(call(read, new ToolAllowance(), controller.signal)).rejects.toThrow();
    expect(handle.close).toHaveBeenCalledOnce();
  });
  it('rejects oversized files before reading their content', async () => {
    const handle = new MemoryHandle(Buffer.from('x'.repeat(101)));
    memoryFs.open.mockResolvedValueOnce(handle);
    await expect(call(read, new ToolAllowance({ messageBytes: 100 }))).rejects.toThrow('source-byte-limit');
    expect(handle.read).not.toHaveBeenCalled();
    expect(handle.close).toHaveBeenCalledOnce();
  });
  it.each([Buffer.from([255]), Buffer.from('a\0b')])('rejects invalid UTF-8 or binary source: %s', async (bytes) => {
    memoryFs.put(join(unitSource, 'example.ts'), bytes);
    await expect(call(read)).rejects.toThrow('binary-source');
    expect(memoryFs.handles[0]?.close).toHaveBeenCalledOnce();
  });
  it('sorts and filters files, with explicit omissions and inert entries', async () => {
    memoryFs.links.add(join(unitSource, 'link'));
    expect(await call(list)).toMatchObject({
      files: ['example.ts'],
      omitted: 1,
      inert: 1,
      complete: false,
    });
    expect(await call({ name: 'list_files', arguments: { prefix: 'nested/', limit: 10 } })).toMatchObject({
      files: ['nested/other.ts'],
      inert: 1,
    });
  });
  it('matches literal text, not regex syntax, with original line numbers', async () => {
    expect(await call({ name: 'search', arguments: { query: 'needle', limit: 1 } })).toMatchObject({
      matches: [{ path: 'example.ts', line: 2, text: 'second needle\n' }],
      capped: true,
      complete: false,
    });
    expect(await call({ name: 'search', arguments: { query: '.*', limit: 10 } })).toMatchObject({
      matches: [],
      complete: true,
    });
  });
  it('reports search omissions and inherited capture coverage', async () => {
    memoryFs.put(join(unitSource, 'binary'), Buffer.from([255]));
    expect(await call({ name: 'search', arguments: { query: 'absent', limit: 10 } })).toMatchObject({
      omittedFiles: 1,
      complete: false,
    });
    expect(
      await Effect.runPromise(
        callCapturedTool(
          {
            ...capture,
            coverage: {
              excludedUntrackedFiles: 0,
              omittedSourceFiles: 0,
              omittedRequiredSourceFiles: 0,
              omittedContextSourceFiles: 0,
              inertSymlinks: 1,
              inertSubmodules: 1,
            },
          },
          { name: 'list_files', arguments: { prefix: '', limit: 10 } },
          new ToolAllowance(),
          new AbortController().signal,
        ),
      ),
    ).toMatchObject({ complete: false });
  });
  it('reads only the authoritative manifest-selected patch', async () => {
    expect(await call({ name: 'read_diff', arguments: { fileId: '000001' } })).toEqual({
      fileId: '000001',
      text: '@@ -1 +1 @@\n-old\n+new\n',
      complete: true,
    });
    expect(memoryFs.open.mock.calls.map(([path]) => path)).toEqual([
      join(unitBundle, 'manifest.json'),
      join(unitBundle, 'diffs', '000001.diff'),
    ]);
  });
  it.each([
    '{broken',
    '{"version":1,"files":[]}',
    '{"version":2,"files":{}}',
    '{"version":2,"files":[{"id":"000001","diffFile":"../private"}]}',
    '{"version":2,"files":[{"id":"000001","diffFile":"diffs/000001.diff"},{"id":"000001","diffFile":"diffs/000001.diff"}]}',
  ])('rejects malformed or ambiguous manifest data: %s', async (manifest) => {
    memoryFs.put(join(unitBundle, 'manifest.json'), manifest);
    await expect(call({ name: 'read_diff', arguments: { fileId: '000001' } })).rejects.toThrow();
    expect(memoryFs.open).toHaveBeenCalledTimes(1);
  });
  it('stops enumeration at the entry bound and closes the directory iterator', async () => {
    let closed = false;
    let reachedSentinel = false;
    memoryFs.opendir.mockResolvedValueOnce(
      memoryDirectory(
        (async function* () {
          try {
            for (let index = 0; index < 20_001; index++) yield directoryEntry(`file-${index}`);
            reachedSentinel = true;
            yield directoryEntry('must-not-be-enumerated');
          } finally {
            closed = true;
          }
        })(),
      ),
    );
    await expect(call(list)).rejects.toThrow('source-file-limit');
    expect(closed).toBe(true);
    expect(reachedSentinel).toBe(false);
  });
});
