import { createHash } from 'node:crypto';
import { link, mkdtemp, mkdir, rename, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { execaSync } from 'execa';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadReviewBundle } from '../review/bundle.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { McpClient } from './client.ts';
import { ToolDispatcher, type ReviewToolCall } from './tools.ts';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function capture(): Promise<CapturedRevision> {
  const root = await mkdtemp(join(tmpdir(), 'redline-tools-'));
  roots.push(root);
  const sourceDirectory = join(root, 'source');
  const reviewDirectory = join(root, 'bundle');
  await mkdir(join(sourceDirectory, 'nested'), { recursive: true });
  await mkdir(join(reviewDirectory, 'diffs'), { recursive: true });
  await writeFile(join(sourceDirectory, 'example.ts'), 'first\r\nsecond needle\nthird needle');
  await writeFile(join(sourceDirectory, 'nested', 'other.ts'), 'other needle\n');
  await writeFile(
    join(reviewDirectory, 'manifest.json'),
    JSON.stringify({ version: 2, files: [{ id: '000001', diffFile: 'diffs/000001.diff' }] }),
  );
  await writeFile(join(reviewDirectory, 'diffs', '000001.diff'), '@@ -1 +1 @@\n-old\n+new\n');
  return { sourceDirectory, reviewDirectory, dispose: async () => undefined };
}
function dispatch(captured: CapturedRevision, request: ReviewToolCall, client = new McpClient({ profile: 'local' })) {
  return Effect.runPromise(
    Effect.scoped(new ToolDispatcher().call(request, { capture: captured, mcp: client, sessions: new Map() })),
  );
}

describe('captured-source review tools', () => {
  it.each([524288, 524289])('enforces the independent 512 KiB captured read bound at %i bytes', (bytes) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const captured = yield* Effect.tryPromise(() => capture());
        yield* Effect.tryPromise(() =>
          writeFile(join(captured.sourceDirectory, 'bounded.ts'), 'line\n' + 'x'.repeat(bytes - 5)),
        );
        const result = yield* Effect.result(
          Effect.scoped(
            new ToolDispatcher().call(
              {
                kind: 'capture',
                name: 'read_file',
                arguments: { path: 'bounded.ts', startLine: 1, endLine: 1 },
              },
              { capture: captured, mcp: new McpClient({ profile: 'local' }), sessions: new Map() },
            ),
          ),
        );
        expect(result).toMatchObject(
          bytes === 524288 ? { success: { content: { text: 'line\n' } } } : { failure: { code: 'source-byte-limit' } },
        );
      }),
    ),
  );

  it.each(['never-admitted', 'required', 'unknown-admission', 'lost-inventory', 'changed-manifest'] as const)(
    'corrects a missing path only with intact optional-path admission evidence: %s',
    (state) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const captured = yield* Effect.tryPromise(() => capture());
          const head = 'a'.repeat(40);
          const hash = (value: string) => createHash('sha256').update(value).digest('hex');
          const manifest = JSON.stringify({
            version: 2,
            head,
            files: state === 'required' ? [{ newPath: 'absent.ts', reviewed: true }] : [],
          });
          yield* Effect.tryPromise(() => writeFile(join(captured.reviewDirectory, 'manifest.json'), manifest));
          const sourceHashes = new Map([
            [JSON.stringify(['manifest']), hash(manifest)],
            [JSON.stringify(['inventory', head]), hash(JSON.stringify(['example.ts', 'nested/other.ts']))],
          ]);
          if (state === 'unknown-admission') sourceHashes.delete(JSON.stringify(['inventory', head]));
          if (state === 'lost-inventory')
            yield* Effect.tryPromise(() => rm(join(captured.sourceDirectory, 'example.ts')));
          if (state === 'changed-manifest')
            yield* Effect.tryPromise(() => writeFile(join(captured.reviewDirectory, 'manifest.json'), '{}'));
          const bound = {
            ...captured,
            sourceHashes,
            contextSnapshot: { repository: '/synthetic', base: 'b'.repeat(40), head },
          };
          const result = yield* Effect.result(
            Effect.scoped(
              new ToolDispatcher().call(
                {
                  kind: 'capture',
                  name: 'read_file',
                  arguments: { path: 'absent.ts', startLine: 1, endLine: 1 },
                },
                { capture: bound, mcp: new McpClient({ profile: 'local' }), sessions: new Map() },
              ),
            ),
          );
          expect(result).toMatchObject({
            failure: {
              code:
                state === 'never-admitted'
                  ? 'source-not-captured'
                  : state === 'lost-inventory' || state === 'changed-manifest'
                    ? 'capture-changed'
                    : 'source-missing',
            },
          });
        }),
      ),
  );

  it('keeps captured tools available after two minutes without refreshing the shared client', async () => {
    const captured = await capture();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const client = new McpClient({ profile: 'local' });
      clock.mockReturnValue(130_000);
      expect(
        await dispatch(
          captured,
          { kind: 'capture', name: 'search', arguments: { query: 'needle', limit: 100 } },
          client,
        ),
      ).toMatchObject({ status: 'success', content: { complete: true } });
    } finally {
      clock.mockRestore();
    }
  });
  it('keeps the same captured-tool client usable beyond 100 calls', async () => {
    const captured = await capture();
    const client = new McpClient({ profile: 'local' });
    for (let index = 0; index < 105; index++) {
      expect(
        await dispatch(
          captured,
          { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 100 } },
          client,
        ),
      ).toMatchObject({ status: 'success', content: { complete: true } });
    }
    expect(client.usage()).toMatchObject({ attempts: 105, active: 0 });
  });
  it('accepts caller-selected line ranges, queries and result counts beyond the former tool caps', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'long.ts'), 'needle\n'.repeat(1500));
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'long.ts', startLine: 1, endLine: 1500 },
      }),
    ).toMatchObject({ content: { endLine: 1500, text: 'needle\n'.repeat(1500) } });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'search',
        arguments: { query: 'needle', limit: 1500 },
      }),
    ).toMatchObject({ content: { matches: expect.any(Array), capped: true } });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'search',
        arguments: { query: 'x'.repeat(300), limit: 1500 },
      }),
    ).toMatchObject({ content: { matches: [], complete: true } });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'list_files',
        arguments: { prefix: '', limit: 1500 },
      }),
    ).toMatchObject({ content: { complete: true } });
  });
  it('lists files, reads exact line endings and searches literal text with source line numbers', async () => {
    const captured = await capture();
    expect(
      await dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 100 } }),
    ).toMatchObject({
      status: 'success',
      content: { files: ['example.ts', 'nested/other.ts'], omitted: 0, complete: true },
    });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'example.ts', startLine: 1, endLine: 2 },
      }),
    ).toMatchObject({ content: { startLine: 1, endLine: 2, text: 'first\r\nsecond needle\n' }, redacted: false });
    expect(
      await dispatch(captured, { kind: 'capture', name: 'search', arguments: { query: 'needle', limit: 100 } }),
    ).toMatchObject({
      content: {
        matches: [
          { path: 'example.ts', line: 2, text: 'second needle\n' },
          { path: 'example.ts', line: 3, text: 'third needle' },
          { path: 'nested/other.ts', line: 1, text: 'other needle\n' },
        ],
        complete: true,
      },
    });
    expect(
      await dispatch(captured, { kind: 'capture', name: 'search', arguments: { query: '.*', limit: 100 } }),
    ).toMatchObject({ content: { matches: [], complete: true } });
    expect(
      await dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000001' } }),
    ).toMatchObject({ content: { fileId: '000001', text: '@@ -1 +1 @@\n-old\n+new\n' } });
  });
  it.each([
    ['list_files', 'added'],
    ['list_files', 'deleted'],
    ['list_files', 'renamed'],
    ['search', 'added'],
    ['search', 'deleted'],
    ['search', 'renamed'],
    ['search', 'enlarged'],
    ['search', 'binary'],
  ] as const)('rejects %s completeness after a captured file is %s', async (name, change) => {
    const captured = await capture();
    const head = 'a'.repeat(40);
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    const sourceHashes = new Map([
      [JSON.stringify([head, 'example.ts']), hash('first\r\nsecond needle\nthird needle')],
      [JSON.stringify([head, 'nested/other.ts']), hash('other needle\n')],
      [JSON.stringify(['inventory', head]), hash(JSON.stringify(['example.ts', 'nested/other.ts']))],
    ]);
    const bound = {
      ...captured,
      sourceHashes,
      contextSnapshot: { repository: '/synthetic', base: 'b'.repeat(40), head },
    };
    if (change === 'added') await writeFile(join(captured.sourceDirectory, 'extra.ts'), 'extra needle\n');
    else if (change === 'deleted') await rm(join(captured.sourceDirectory, 'example.ts'));
    else if (change === 'enlarged' || change === 'binary')
      await writeFile(join(captured.sourceDirectory, 'example.ts'), change === 'binary' ? '\0' : 'x'.repeat(524289));
    else await rename(join(captured.sourceDirectory, 'example.ts'), join(captured.sourceDirectory, 'renamed.ts'));
    const args = name === 'list_files' ? { prefix: '', limit: 100 } : { query: 'needle', limit: 100 };
    await expect(dispatch(bound, { kind: 'capture', name, arguments: args })).rejects.toThrow('capture-changed');
  });

  it('filters capture paths and preserves UTF-8 text with exact matching line numbers', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'nested', 'unicode.ts'), 'π first\r\nλ needle\r\n');
    expect(
      await dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: 'nested/', limit: 10 } }),
    ).toMatchObject({ content: { files: ['nested/other.ts', 'nested/unicode.ts'], complete: true } });
    expect(
      await dispatch(captured, { kind: 'capture', name: 'search', arguments: { query: 'λ needle', limit: 10 } }),
    ).toMatchObject({
      content: { matches: [{ path: 'nested/unicode.ts', line: 2, text: 'λ needle\r\n' }], complete: true },
    });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'nested/unicode.ts', startLine: 2, endLine: 2 },
      }),
    ).toMatchObject({ content: { text: 'λ needle\r\n' } });
  });
  it('reports capped lists, capped matches, binary files and capture omissions', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'binary'), Buffer.from([0, 255]));
    expect(
      await dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 1 } }),
    ).toMatchObject({ content: { omitted: 2, complete: false } });
    expect(
      await dispatch(captured, { kind: 'capture', name: 'search', arguments: { query: 'needle', limit: 1 } }),
    ).toMatchObject({ content: { omittedFiles: 1, capped: true, complete: false } });
    const incomplete = {
      ...captured,
      coverage: {
        excludedUntrackedFiles: 0,
        omittedSourceFiles: 1,
        omittedRequiredSourceFiles: 0,
        omittedContextSourceFiles: 1,
        inertSymlinks: 0,
        inertSubmodules: 0,
      },
    };
    expect(
      await dispatch(incomplete, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 100 } }),
    ).toMatchObject({ content: { coverage: { omittedSourceFiles: 1 }, complete: false } });
  });
  it('rejects traversal, final and directory symlinks, malformed ranges and forged diff identifiers', async () => {
    const captured = await capture();
    await symlink('/etc/passwd', join(captured.sourceDirectory, 'link'));
    await symlink(captured.sourceDirectory, join(captured.sourceDirectory, 'alias'));
    for (const path of ['../outside', '/etc/passwd', 'link', 'alias/example.ts', 'nested/../example.ts']) {
      await expect(
        dispatch(captured, { kind: 'capture', name: 'read_file', arguments: { path, startLine: 1, endLine: 1 } }),
      ).rejects.toThrow('MCP');
    }
    for (const range of [
      { startLine: 0, endLine: 1 },
      { startLine: 2, endLine: 1 },
      { startLine: 1, endLine: Number.MAX_SAFE_INTEGER + 1 },
      { startLine: 500, endLine: 501 },
    ]) {
      await expect(
        dispatch(captured, { kind: 'capture', name: 'read_file', arguments: { path: 'example.ts', ...range } }),
      ).rejects.toThrow('MCP');
    }
    await expect(
      dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '../manifest.json' } }),
    ).rejects.toThrow('invalid-file-id');
    await expect(
      dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000002' } }),
    ).rejects.toThrow('invalid-file-id');
    expect(
      await dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 100 } }),
    ).toMatchObject({ content: { inert: 2, complete: false } });
  });
  it('bounds source reads and attempts without charging capture calls to external transport bytes', async () => {
    const captured = await capture();
    const sourceLimit = new McpClient({ profile: 'local', limits: { messageBytes: 10 } });
    await expect(
      dispatch(
        captured,
        { kind: 'capture', name: 'read_file', arguments: { path: 'example.ts', startLine: 1, endLine: 1 } },
        sourceLimit,
      ),
    ).rejects.toThrow('source-byte-limit');
    const scanLimit = new McpClient({ profile: 'local', limits: { transportBytes: 10 } });
    expect(
      await dispatch(
        captured,
        { kind: 'capture', name: 'search', arguments: { query: 'needle', limit: 10 } },
        scanLimit,
      ),
    ).toMatchObject({ status: 'success', content: { complete: true } });
    const attempts = new McpClient({ profile: 'local', limits: { attempts: 1 } });
    await dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 10 } }, attempts);
    await expect(
      dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 10 } }, attempts),
    ).rejects.toThrow('attempt-limit');
  });
  it('keeps captured tools usable after repeated scans exceed the old shared 16 MiB allowance', async () => {
    const captured = await capture();
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        writeFile(join(captured.sourceDirectory, `scan-${index}.ts`), 'x'.repeat(128 * 1024 - 1) + '\n'),
      ),
    );
    const client = new McpClient({ profile: 'local' });
    for (let scan = 0; scan < 18; scan++)
      expect(
        await dispatch(
          captured,
          {
            kind: 'capture',
            name: 'search',
            arguments: { query: 'absent-query', limit: 1 },
          },
          client,
        ),
      ).toMatchObject({ status: 'success', content: { matches: [], complete: true } });
    expect(
      await dispatch(
        captured,
        {
          kind: 'capture',
          name: 'read_file',
          arguments: { path: 'example.ts', startLine: 1, endLine: 1 },
        },
        client,
      ),
    ).toMatchObject({ content: { text: 'first\r\n' } });
    expect(
      await dispatch(
        captured,
        {
          kind: 'capture',
          name: 'list_files',
          arguments: { prefix: '', limit: 100 },
        },
        client,
      ),
    ).toMatchObject({ status: 'success' });
    expect(
      await dispatch(
        captured,
        {
          kind: 'capture',
          name: 'read_diff',
          arguments: { fileId: '000001' },
        },
        client,
      ),
    ).toMatchObject({ content: { fileId: '000001' } });
    expect(client.usage()).toEqual({ attempts: 21, bytes: 0, active: 0 });
  });
  it('rejects unknown connections, shell-like tool requests and extra arguments', async () => {
    const captured = await capture();
    await expect(
      dispatch(captured, { kind: 'mcp', connectionId: 'not-configured', name: 'echo', arguments: {} }),
    ).rejects.toThrow('unknown-connection');
    await expect(
      dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'example.ts', startLine: 1, endLine: 1, command: 'ignored' },
      }),
    ).rejects.toThrow('invalid-input');
  });
  it('reads empty files and stops at EOF without inventing source lines or line endings', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'empty'), '');
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'empty', startLine: 1, endLine: 1 },
      }),
    ).toMatchObject({ content: { startLine: 1, endLine: 0, text: '', complete: true } });
    expect(
      await dispatch(captured, {
        kind: 'capture',
        name: 'read_file',
        arguments: { path: 'example.ts', startLine: 3, endLine: 1000 },
      }),
    ).toMatchObject({ content: { startLine: 3, endLine: 3, text: 'third needle', complete: true } });
  });
  it.each([
    { name: 'list_files', arguments: { prefix: '', limit: 0 } },
    { name: 'list_files', arguments: { prefix: '../', limit: 1 } },
    { name: 'list_files', arguments: { prefix: '', limit: Number.MAX_SAFE_INTEGER + 1 } },
    { name: 'search', arguments: { query: '', limit: 1 } },
    { name: 'search', arguments: { query: 'two\nlines', limit: 1 } },
    { name: 'search', arguments: { query: 'bad\0query', limit: 1 } },
    { name: 'read_file', arguments: { path: 'nested', startLine: 1, endLine: 1 } },
    { name: 'read_file', arguments: null },
    { name: 'read_file', arguments: { path: 'example.ts', startLine: 1.5, endLine: 2 } },
  ] as const)('rejects invalid captured arguments through the dispatcher: %j', async (request) => {
    await expect(dispatch(await capture(), { kind: 'capture', ...request })).rejects.toThrow('MCP');
  });
  it.each([
    '{broken',
    JSON.stringify({ version: 1, files: [] }),
    JSON.stringify({ version: 2, files: {} }),
    JSON.stringify({ version: 2, files: [null] }),
    JSON.stringify({ version: 2, files: [{ id: '000001', diffFile: '../source/example.ts' }] }),
    JSON.stringify({
      version: 2,
      files: [
        { id: '000001', diffFile: 'diffs/000001.diff' },
        { id: '000001', diffFile: 'diffs/000001.diff' },
      ],
    }),
  ])('rejects malformed, duplicated or escaping diff manifests: %s', async (manifest) => {
    const captured = await capture();
    await writeFile(join(captured.reviewDirectory, 'manifest.json'), manifest);
    await expect(
      dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000001' } }),
    ).rejects.toThrow('MCP');
  });
  it('rejects symlink aliases for the capture root and authoritative bundle paths', async () => {
    const captured = await capture();
    const rootAlias = captured.sourceDirectory + '-alias';
    await symlink(captured.sourceDirectory, rootAlias);
    await expect(
      dispatch(
        { ...captured, sourceDirectory: rootAlias },
        { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 10 } },
      ),
    ).rejects.toThrow('symlink-denied');
    const manifest = join(captured.reviewDirectory, 'manifest.json');
    await rename(manifest, manifest + '.original');
    await symlink(manifest + '.original', manifest);
    await expect(
      dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000001' } }),
    ).rejects.toThrow('MCP');
    await rm(manifest);
    await rename(manifest + '.original', manifest);
    const diffs = join(captured.reviewDirectory, 'diffs');
    await rename(diffs, diffs + '.original');
    await symlink(diffs + '.original', diffs);
    await expect(
      dispatch(captured, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000001' } }),
    ).rejects.toThrow('symlink-denied');
  });
  it('reports oversized and non-UTF-8 search files as omissions rather than a complete result', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'oversized'), 'x'.repeat(129));
    await writeFile(join(captured.sourceDirectory, 'non-utf8'), Buffer.from([255, 254, 253]));
    const client = new McpClient({ profile: 'local', limits: { messageBytes: 128 } });
    expect(
      await dispatch(
        captured,
        { kind: 'capture', name: 'search', arguments: { query: 'not-present', limit: 10 } },
        client,
      ),
    ).toMatchObject({ content: { matches: [], omittedFiles: 2, complete: false } });
  });
  it('preserves explicit inert-source coverage in complete flags', async () => {
    const captured = await capture();
    const incomplete = {
      ...captured,
      coverage: {
        excludedUntrackedFiles: 0,
        omittedSourceFiles: 0,
        omittedRequiredSourceFiles: 0,
        omittedContextSourceFiles: 0,
        inertSymlinks: 1,
        inertSubmodules: 1,
      },
    };
    expect(
      await dispatch(incomplete, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 10 } }),
    ).toMatchObject({ content: { coverage: { inertSymlinks: 1, inertSubmodules: 1 }, complete: false } });
    expect(
      await dispatch(incomplete, { kind: 'capture', name: 'search', arguments: { query: 'needle', limit: 10 } }),
    ).toMatchObject({ content: { complete: false } });
  });
  it('bounds each captured result without exhausting later capture calls', async () => {
    const captured = await capture();
    await writeFile(join(captured.sourceDirectory, 'a'), 'a\n');
    const longPath = 'x'.repeat(200);
    await writeFile(join(captured.sourceDirectory, longPath), 'a\n');
    const client = new McpClient({ profile: 'local', limits: { transportBytes: 128, messageBytes: 128 } });
    const request = { kind: 'capture', name: 'read_file', arguments: { path: 'a', startLine: 1, endLine: 1 } } as const;
    expect(await dispatch(captured, request, client)).toMatchObject({ status: 'success' });
    await expect(
      dispatch(captured, { ...request, arguments: { ...request.arguments, path: longPath } }, client),
    ).rejects.toThrow('byte-limit');
    expect(await dispatch(captured, request, client)).toMatchObject({ status: 'success' });
    expect(client.usage()).toEqual({ attempts: 3, bytes: 0, active: 0 });
  });
  it('cancels captured-source work and releases its shared operation slot', async () => {
    const captured = await capture();
    const client = new McpClient({ profile: 'local' });
    const controller = new AbortController();
    const pending = Effect.runPromise(
      Effect.scoped(
        new ToolDispatcher().call(
          { kind: 'capture', name: 'read_file', arguments: { path: 'example.ts', startLine: 1, endLine: 3 } },
          { capture: captured, mcp: client, sessions: new Map() },
        ),
      ),
      { signal: controller.signal },
    );
    void pending.catch(() => undefined);
    try {
      await expect.poll(() => client.usage().active).toBe(1);
      controller.abort();
      await expect(pending).rejects.toThrow();
      await expect.poll(() => client.usage().active).toBe(0);
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
    }
  });
  it('bounds capture directory depth before recursive enumeration can continue', async () => {
    const captured = await capture();
    await mkdir(join(captured.sourceDirectory, ...Array.from({ length: 33 }, () => 'nested')), { recursive: true });
    await expect(
      dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 1 } }),
    ).rejects.toThrow('source-depth');
  });
  it('bounds total captured entries even when listing requests only one result', async () => {
    const captured = await capture();
    const original = join(captured.sourceDirectory, 'example.ts');
    for (let batch = 0; batch < 20_000; batch += 250) {
      await Promise.all(
        Array.from({ length: 250 }, (_, index) =>
          link(original, join(captured.sourceDirectory, `entry-${batch + index}`)),
        ),
      );
    }
    await expect(
      dispatch(captured, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 1 } }),
    ).rejects.toThrow('source-file-limit');
  }, 20_000);
  it('uses an actual Git capture, not the changed live checkout, for source and diff reads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'redline-tools-git-'));
    roots.push(root);
    const repository = join(root, 'repository');
    await mkdir(repository);
    const environment = {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@localhost',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@localhost',
    };
    const git = (...args: string[]): string =>
      execaSync('git', ['-C', repository, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
        env: environment,
        extendEnv: false,
      }).stdout;
    git('init', '--quiet', '--template=');
    await writeFile(join(repository, 'example.ts'), 'old\n');
    await writeFile(join(repository, 'asset.bin'), Buffer.from([0, 255]));
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    await writeFile(join(repository, 'example.ts'), 'captured\n');
    git('add', '.');
    git('commit', '-qm', 'head');
    const captured = await new GitRevisionSource(
      {
        repository,
        base,
        target: { kind: 'revision', head: 'HEAD', comparison: 'direct' },
        outputDirectory: join(root, 'capture'),
      },
      environment,
    ).capture(new AbortController().signal);
    try {
      const bundle = await Effect.runPromise(loadReviewBundle(captured), { signal: AbortSignal.timeout(2000) });
      const bound = { ...captured, sourceHashes: bundle.sourceHashes };
      expect(
        await dispatch(bound, { kind: 'capture', name: 'list_files', arguments: { prefix: '', limit: 100 } }),
      ).toMatchObject({
        content: { files: ['example.ts'], complete: true },
      });
      expect(
        await dispatch(bound, { kind: 'capture', name: 'search', arguments: { query: 'captured', limit: 100 } }),
      ).toMatchObject({
        content: { matches: [{ path: 'example.ts', line: 1, text: 'captured\n' }], complete: true },
      });
      await writeFile(join(repository, 'example.ts'), 'changed-after-capture\n');
      expect(
        await dispatch(bound, {
          kind: 'capture',
          name: 'read_file',
          arguments: { path: 'example.ts', startLine: 1, endLine: 1 },
        }),
      ).toMatchObject({ content: { text: 'captured\n' } });
      const diff = await dispatch(bound, { kind: 'capture', name: 'read_diff', arguments: { fileId: '000001' } });
      expect(JSON.stringify(diff)).toContain('+captured');
      expect(JSON.stringify(diff)).not.toContain('changed-after-capture');
    } finally {
      await captured.dispose();
    }
  });
});
