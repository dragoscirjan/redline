import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpClient, type McpServerConfiguration } from './client.ts';
import { memoryFs, unitBundle, unitSource } from './memory-fs.fixture.ts';
import { sdkBoundary } from './sdk-double.fixture.ts';
import { ToolDispatcher, type ToolExecutionContext } from './tools.ts';

vi.mock('node:fs/promises', async () => {
  const { memoryFs: fs } = await import('./memory-fs.fixture.ts');
  return { lstat: fs.lstat, open: fs.open, opendir: fs.opendir, realpath: fs.realpath };
});
vi.mock('@modelcontextprotocol/sdk/client/index.js', async () => {
  const { SdkClientDouble } = await import('./sdk-double.fixture.ts');
  return { Client: SdkClientDouble };
});
beforeEach(() => {
  memoryFs.reset();
  sdkBoundary.reset();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network I/O is forbidden in this unit suite')));
});
afterEach(() => vi.unstubAllGlobals());
const capture = { sourceDirectory: unitSource, reviewDirectory: unitBundle, dispose: async () => undefined };
function context(): ToolExecutionContext {
  return { capture, mcp: new McpClient({ profile: 'local' }), sessions: new Map() };
}
function invoke(input: unknown, execution = context()) {
  const dispatcher = new ToolDispatcher();
  // Exercise malformed JavaScript-facing inputs without pretending they satisfy the TypeScript request union.
  return Effect.runPromise(Effect.scoped(Reflect.apply(dispatcher.call, dispatcher, [input, execution])));
}

describe('ToolDispatcher, unit with external boundaries isolated', () => {
  it('returns a recoverable failure for a nonnumeric six-character diff ID', async () => {
    const call = context().mcp.callCapturedTool(capture, { name: 'read_diff', arguments: { fileId: 'abcdef' } });
    expect(await Effect.runPromise(Effect.flip(call))).toMatchObject({ code: 'invalid-file-id' });
    expect(memoryFs.open).not.toHaveBeenCalled();
  });

  it.each([
    { operation: 'realpath', code: 'ENOENT', expected: 'source-missing' },
    { operation: 'lstat', code: 'EACCES', expected: 'access-denied' },
    { operation: 'lstat', code: 'EPERM', expected: 'access-denied' },
  ] as const)('preserves $operation $code when listing a capture', async ({ operation, code, expected }) => {
    memoryFs[operation].mockRejectedValueOnce(Object.assign(new Error('private path'), { code }));
    const call = context().mcp.callCapturedTool(capture, { name: 'list_files', arguments: { prefix: '', limit: 1 } });
    expect(await Effect.runPromise(Effect.flip(call))).toMatchObject({ code: expected });
  });
  it.each([
    { input: null, code: 'invalid-input' },
    { input: [], code: 'invalid-input' },
    { input: { kind: 'shell', connectionId: 'unit', name: 'run', arguments: {} }, code: 'unknown-tool-kind' },
    { input: { kind: 'capture', name: 'shell', arguments: {} }, code: 'unknown-captured-tool' },
    { input: { kind: 'capture', name: ['read_file'], arguments: {} }, code: 'unknown-captured-tool' },
    { input: { kind: 'capture', name: 'read_file', arguments: {}, executable: '/untrusted' }, code: 'invalid-input' },
    { input: { kind: 'mcp', connectionId: 'not-registered', name: 'echo', arguments: {} }, code: 'unknown-connection' },
    { input: { kind: 'mcp', connectionId: 'bad name', name: 'echo', arguments: {} }, code: 'invalid-name' },
  ])('rejects invalid routing without accessing SDK or files: $code', async ({ input, code }) => {
    await expect(invoke(input)).rejects.toThrow(code);
    expect(sdkBoundary.connect).not.toHaveBeenCalled();
    expect(sdkBoundary.request).not.toHaveBeenCalled();
    expect(memoryFs.open).not.toHaveBeenCalled();
    expect(memoryFs.opendir).not.toHaveBeenCalled();
  });
  it.each([
    {
      name: 'list_files',
      arguments: { prefix: '', limit: 10 },
      expected: { files: ['example.ts', 'nested/other.ts'], complete: true },
    },
    {
      name: 'read_file',
      arguments: { path: 'example.ts', startLine: 1, endLine: 2 },
      expected: { text: 'first\r\nsecond needle\n' },
    },
    {
      name: 'search',
      arguments: { query: 'other', limit: 10 },
      expected: { matches: [{ path: 'nested/other.ts', line: 1, text: 'other needle\n' }] },
    },
    { name: 'read_diff', arguments: { fileId: '000001' }, expected: { text: '@@ -1 +1 @@\n-old\n+new\n' } },
  ] as const)(
    'dispatches $name using the supplied capture, not a live repository',
    async ({ name, arguments: args, expected }) => {
      const execution = context();
      const result = await invoke({ kind: 'capture', name, arguments: args }, execution);
      expect(result).toMatchObject({ status: 'success', content: expected });
      expect(execution.mcp.usage().attempts).toBe(1);
      expect(sdkBoundary.connect).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it('propagates captured-tool validation failures and releases the shared slot', async () => {
    const execution = context();
    await expect(invoke({ kind: 'capture', name: 'read_file', arguments: {} }, execution)).rejects.toThrow(
      'invalid-input',
    );
    expect(execution.mcp.usage().active).toBe(0);
    expect(memoryFs.open).not.toHaveBeenCalled();
  });
  it('does not accept a caller-forged session handle even when its connection ID matches', async () => {
    const execution = context();
    await expect(
      invoke(
        { kind: 'mcp', connectionId: 'unit', name: 'echo', arguments: {} },
        {
          ...execution,
          sessions: new Map([['unit', { connectionId: 'unit' }]]),
        },
      ),
    ).rejects.toThrow('invalid-session');
    expect(sdkBoundary.request).not.toHaveBeenCalled();
  });
  it('routes identical names through the selected SDK session rather than flattening IDs', async () => {
    const client = new McpClient({ profile: 'local' });
    const dispatcher = new ToolDispatcher();
    const config = (id: string): McpServerConfiguration => ({
      id,
      required: true,
      tools: [{ name: 'echo', readOnly: true }],
      transport: { kind: 'http', url: 'https://unit.invalid/mcp', headers: {}, credentials: {} },
    });
    const tool = {
      name: 'echo',
      inputSchema: { type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false },
    };
    sdkBoundary.request
      .mockResolvedValueOnce({ tools: [tool] })
      .mockResolvedValueOnce({ tools: [tool] })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'two' }] });
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const one = yield* client.connect(config('one'));
          const two = yield* client.connect(config('two'));
          yield* client.listTools(one);
          yield* client.listTools(two);
          return yield* dispatcher.call(
            { kind: 'mcp', connectionId: 'two', name: 'echo', arguments: { value: 'two' } },
            {
              capture,
              mcp: client,
              sessions: new Map([
                ['one', one],
                ['two', two],
              ]),
            },
          );
        }),
      ),
    );
    expect(result).toMatchObject({ status: 'success', content: [{ type: 'text', text: 'two' }] });
    expect(sdkBoundary.request.mock.contexts.at(-1)).toBe([...sdkBoundary.instances][1]);
    expect(memoryFs.open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
