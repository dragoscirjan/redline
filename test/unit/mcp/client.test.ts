import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpClient, type McpServerConfiguration, type McpSession } from '../../../src/mcp/client.ts';
import { sdkBoundary } from '../../fixtures/mcp-sdk-double.ts';

vi.mock('@modelcontextprotocol/sdk/client/index.js', async () => {
  const { SdkClientDouble } = await import('../../fixtures/mcp-sdk-double.ts');
  return { Client: SdkClientDouble };
});
beforeEach(() => {
  sdkBoundary.reset();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network I/O is forbidden in this unit suite')));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const definition = (name = 'echo') => ({ name, description: 'Unit tool', inputSchema: {
  type: 'object', properties: { value: { type: 'string' } }, additionalProperties: false,
}, outputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } });
const config = (required = true, id = 'unit', tools = ['echo'], credentials: Record<string, string> = {}): McpServerConfiguration => ({
  id, required, tools: tools.map(name => ({ name, readOnly: true })),
  transport: { kind: 'http', url: 'https://unit.invalid/mcp', headers: {}, credentials },
});
async function session(client: McpClient, run: (session: McpSession) => Promise<void>, configuration = config()): Promise<void> {
  return Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const connected = yield* client.connect(configuration);
    return yield* Effect.tryPromise({ try: () => run(connected), catch: error => error });
  })));
}

describe('McpClient, unit at the external SDK boundary', () => {
  it('offers a warning before any SDK connection and rejects unknown configuration', async () => {
    const client = new McpClient({ profile: 'local' });
    expect(client.securityWarnings()[0]).toContain('not sandboxed');
    await expect(Effect.runPromise(Effect.scoped(client.connect({ ...config(), extra: true })))).rejects.toThrow('invalid-input');
    expect(sdkBoundary.connect).not.toHaveBeenCalled();
    expect(client.observations()).toEqual([]);
  });
  it('rejects CI write permissions before opening any SDK connection', async () => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    await expect(Effect.runPromise(Effect.scoped(client.connect({ ...config(), tools: [{ name: 'write', readOnly: false }] })))).rejects.toThrow('profile-denied');
    expect(sdkBoundary.connect).not.toHaveBeenCalled();
  });
  it('owns the session until its scope closes and closes the SDK exactly once', async () => {
    const client = new McpClient({ profile: 'local' }); let finalized: McpSession | undefined;
    await session(client, async value => { finalized = value; expect(value.connectionId).toBe('unit'); });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
    await expect(Effect.runPromise(client.listTools(finalized))).rejects.toThrow('invalid-session');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('collects all discovery pages, filters selection and returns defensive cached values', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()], nextCursor: 'next' }).mockResolvedValueOnce({ tools: [definition('other')] });
    await session(client, async value => {
      const catalog = await Effect.runPromise(client.listTools(value));
      expect(catalog).toHaveLength(1); expect(catalog[0]?.name).toBe('echo');
      const item = catalog[0]; if (item === undefined) throw new Error('missing unit tool'); Reflect.set(item, 'name', 'changed');
      expect((await Effect.runPromise(client.listTools(value)))[0]?.name).toBe('echo');
      expect(sdkBoundary.request).toHaveBeenNthCalledWith(2, { method: 'tools/list', params: { cursor: 'next' } }, expect.anything(), expect.objectContaining({ signal: expect.any(AbortSignal) }));
      expect(client.usage().attempts).toBe(3);
    });
  });
  it.each([
    { result: { tools: [definition(), definition()] }, code: 'tool-collision' },
    { result: { tools: [] }, code: 'missing-tool' },
    { result: { tools: [{ name: 'bad name', inputSchema: { type: 'object' } }] }, code: 'invalid-name' },
    { result: { tools: [{ name: 'echo', inputSchema: { type: 'object', $ref: 'https://never-fetch.invalid' } }] }, code: 'unsupported-schema' },
    { result: { tools: [{ ...definition(), execution: { taskSupport: 'required' } }] }, code: 'unsupported-task-tool' },
  ])('rejects unusable catalogs instead of returning partial success: $code', async ({ result, code }) => {
    const client = new McpClient({ profile: 'local' }); sdkBoundary.request.mockResolvedValueOnce(result);
    await expect(session(client, async value => { await Effect.runPromise(client.listTools(value)); })).rejects.toThrow(code);
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('stops cursor cycles and finite page budgets', async () => {
    const cycle = new McpClient({ profile: 'local' }); sdkBoundary.request.mockResolvedValue({ tools: [], nextCursor: 'same' });
    await expect(session(cycle, async value => { await Effect.runPromise(cycle.listTools(value)); })).rejects.toThrow('discovery-cycle');
    const pages = new McpClient({ profile: 'local', limits: { pages: 1 } });
    await expect(session(pages, async value => { await Effect.runPromise(pages.listTools(value)); })).rejects.toThrow('page-limit');
  });
  it('forwards validated arguments at the SDK boundary and validates structured output', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] }).mockResolvedValueOnce({ content: [], structuredContent: { value: 'answer' } });
    await session(client, async value => {
      await Effect.runPromise(client.listTools(value));
      expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: { value: 'question' } })))
        .toEqual({ status: 'success', content: [], structuredContent: { value: 'answer' }, redacted: false });
      expect(sdkBoundary.request).toHaveBeenLastCalledWith({ method: 'tools/call', params: { name: 'echo', arguments: { value: 'question' } } }, expect.anything(), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    });
  });
  it('rejects invalid arguments before making an SDK request', async () => {
    const client = new McpClient({ profile: 'local' }); sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    await session(client, async value => {
      await Effect.runPromise(client.listTools(value)); sdkBoundary.request.mockClear();
      await expect(Effect.runPromise(client.callTool(value, { name: 'echo', arguments: { value: 3 } }))).rejects.toThrow('invalid-arguments');
      expect(sdkBoundary.request).not.toHaveBeenCalled();
    });
  });
  it.each([{ content: [] }, { content: [], structuredContent: { value: 3 } }])('rejects missing or invalid structured results: %j', async result => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] }).mockResolvedValueOnce(result);
    await session(client, async value => {
      await Effect.runPromise(client.listTools(value));
      await expect(Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).rejects.toThrow('invalid-result');
    });
  });
  it('distinguishes tool errors from thrown SDK failures and preserves optional warnings', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] }).mockResolvedValueOnce({ isError: true, content: [{ type: 'text', text: 'synthetic' }] })
      .mockRejectedValueOnce(new Error('synthetic-secret'));
    await session(client, async value => {
      await Effect.runPromise(client.listTools(value));
      expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).toMatchObject({ status: 'tool-error' });
      await expect(Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).rejects.toThrow('MCP operation-failed');
      expect(client.readiness()).toEqual({ warnings: ['unit'], requiredCapabilityFailure: false });
    }, config(false));
  });
  it('redacts the transmitted bearer token and escaped credential strings from SDK results', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'quoted\\"secret token' }], structuredContent: { value: 'token' } });
    await session(client, async value => {
      await Effect.runPromise(client.listTools(value));
      expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} })))
        .toEqual({ status: 'success', redacted: true, content: [{ type: 'text', text: '[REDACTED] [REDACTED]' }], structuredContent: { value: '[REDACTED]' } });
    }, config(true, 'unit', ['echo'], { Authorization: '  Bearer token  ', 'X-Key': 'quoted"secret' }));
  });
  it('records unexpected SDK disconnects without exposing SDK error content', async () => {
    const client = new McpClient({ profile: 'local' });
    await session(client, async () => {
      const sdk = [...sdkBoundary.instances][0]; if (sdk === undefined) throw new Error('missing SDK instance');
      sdk.onerror?.(new Error('synthetic-secret'));
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      expect(JSON.stringify(client.observations())).not.toContain('synthetic-secret');
    });
  });
  it('fails the scope on SDK cleanup failure without retaining raw errors', async () => {
    const client = new McpClient({ profile: 'local' }); sdkBoundary.close.mockRejectedValueOnce(new Error('synthetic-secret'));
    await expect(session(client, async () => undefined)).rejects.toThrow('MCP cleanup-failed');
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('expires idle sessions using the same lifetime, with a reserved cleanup interval', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const client = new McpClient({ profile: 'local', limits: { lifetimeMs: 1000 } });
    await session(client, async value => {
      await vi.advanceTimersByTimeAsync(750);
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      await expect(Effect.runPromise(client.listTools(value))).rejects.toThrow('invalid-session');
    });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
  });
});
