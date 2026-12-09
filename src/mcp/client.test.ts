import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpClient, type McpServerConfiguration, type McpSession } from './client.ts';
import { sdkBoundary } from './sdk-double.fixture.ts';

vi.mock('@modelcontextprotocol/sdk/client/index.js', async () => {
  const { SdkClientDouble } = await import('./sdk-double.fixture.ts');
  return { Client: SdkClientDouble };
});
beforeEach(() => {
  sdkBoundary.reset();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network I/O is forbidden in this unit suite')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const definition = (name = 'echo') => ({
  name,
  description: 'Unit tool',
  inputSchema: {
    type: 'object',
    properties: { value: { type: 'string' } },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    properties: { value: { type: 'string' } },
    required: ['value'],
    additionalProperties: false,
  },
});
const config = (
  required = true,
  id = 'unit',
  tools = ['echo'],
  credentials: Record<string, string> = {},
): McpServerConfiguration => ({
  id,
  required,
  tools: tools.map((name) => ({ name, readOnly: true })),
  transport: { kind: 'http', url: 'https://unit.invalid/mcp', headers: {}, credentials },
});
async function session(
  client: McpClient,
  run: (session: McpSession) => Promise<void>,
  configuration = config(),
): Promise<void> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const connected = yield* client.connect(configuration);
        return yield* Effect.tryPromise({ try: () => run(connected), catch: (error) => error });
      }),
    ),
  );
}

describe('McpClient, unit at the external SDK boundary', () => {
  it('shares in-flight discovery instead of rediscovering the same connection concurrently', async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    sdkBoundary.request.mockImplementation(async () => {
      await ready;
      return { tools: [definition()] };
    });
    const client = new McpClient({ profile: 'local' });
    await session(client, async (value) => {
      const catalogs = Promise.all([
        Effect.runPromise(client.listTools(value)),
        Effect.runPromise(client.listTools(value)),
      ]);
      release();
      expect(await catalogs).toHaveLength(2);
      expect(sdkBoundary.request).toHaveBeenCalledOnce();
      expect(await Effect.runPromise(client.listTools(value))).toHaveLength(1);
    });
  });
  it('shares one connection across overlapping calls without a default concurrency cap', async () => {
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    const client = new McpClient({ profile: 'local' });
    await session(client, async (value) => {
      await Effect.runPromise(client.listTools(value));
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = 0;
      sdkBoundary.request.mockImplementation(async () => {
        started++;
        await pending;
        return { content: [], structuredContent: { value: 'shared' } };
      });
      const results = Promise.allSettled(
        Array.from({ length: 6 }, () => Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))),
      );
      try {
        await expect.poll(() => started, { timeout: 500 }).toBe(6);
      } finally {
        release();
        await results;
      }
      expect((await results).every((result) => result.status === 'fulfilled')).toBe(true);
      expect(sdkBoundary.instances.size).toBe(1);
    });
  });
  it('offers a warning before any SDK connection and rejects unknown configuration', async () => {
    const client = new McpClient({ profile: 'local' });
    expect(client.securityWarnings()[0]).toContain('not sandboxed');
    await expect(Effect.runPromise(Effect.scoped(client.connect({ ...config(), extra: true })))).rejects.toThrow(
      'invalid-input',
    );
    expect(sdkBoundary.connect).not.toHaveBeenCalled();
    expect(client.observations()).toEqual([]);
  });
  it('rejects CI write permissions before opening any SDK connection', async () => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    await expect(
      Effect.runPromise(Effect.scoped(client.connect({ ...config(), tools: [{ name: 'write', readOnly: false }] }))),
    ).rejects.toThrow('profile-denied');
    expect(sdkBoundary.connect).not.toHaveBeenCalled();
  });
  it('owns the session until its scope closes and closes the SDK exactly once', async () => {
    const client = new McpClient({ profile: 'local' });
    let finalized: McpSession | undefined;
    await session(client, async (value) => {
      finalized = value;
      expect(value.connectionId).toBe('unit');
    });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
    await expect(Effect.runPromise(client.listTools(finalized))).rejects.toThrow('invalid-session');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('collects all discovery pages, filters selection and returns defensive cached values', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request
      .mockResolvedValueOnce({ tools: [definition()], nextCursor: 'next' })
      .mockResolvedValueOnce({ tools: [definition('other')] });
    await session(client, async (value) => {
      const catalog = await Effect.runPromise(client.listTools(value));
      expect(catalog).toHaveLength(1);
      expect(catalog[0]?.name).toBe('echo');
      const item = catalog[0];
      if (item === undefined) throw new Error('missing unit tool');
      Reflect.set(item, 'name', 'changed');
      expect((await Effect.runPromise(client.listTools(value)))[0]?.name).toBe('echo');
      expect(sdkBoundary.request).toHaveBeenNthCalledWith(
        2,
        { method: 'tools/list', params: { cursor: 'next' } },
        expect.anything(),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(client.usage().attempts).toBe(3);
    });
  });
  it.each([
    { result: { tools: [definition(), definition()] }, code: 'tool-collision' },
    { result: { tools: [] }, code: 'missing-tool' },
    { result: { tools: [{ name: 'bad name', inputSchema: { type: 'object' } }] }, code: 'invalid-name' },
    {
      result: { tools: [{ name: 'echo', inputSchema: { type: 'object', $ref: 'https://never-fetch.invalid' } }] },
      code: 'unsupported-schema',
    },
    { result: { tools: [{ ...definition(), execution: { taskSupport: 'required' } }] }, code: 'unsupported-task-tool' },
  ])('rejects unusable catalogs instead of returning partial success: $code', async ({ result, code }) => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce(result);
    await expect(
      session(client, async (value) => {
        await Effect.runPromise(client.listTools(value));
      }),
    ).rejects.toThrow(code);
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it.each(['unit', 'echo'])('fails closed when credentials collide with a routing identity: %s', async (credential) => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValue({ tools: [definition()] });
    await session(
      client,
      async (value) => {
        await expect(Effect.runPromise(client.listTools(value))).rejects.toThrow('routing-collision');
      },
      config(true, 'unit', ['echo'], { TOKEN: credential }),
    );
  });
  it('keeps routing identities unchanged when later credentials collide with a cached catalog', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    await session(client, async (first) => {
      const catalog = await Effect.runPromise(client.listTools(first));
      await session(
        client,
        async () => {
          await expect(Effect.runPromise(client.listTools(first))).rejects.toThrow('routing-collision');
          sdkBoundary.request.mockResolvedValueOnce({ content: [], structuredContent: { value: 'still-callable' } });
          expect(
            await Effect.runPromise(client.callTool(first, { name: catalog[0]?.name, arguments: {} })),
          ).toMatchObject({ status: 'success' });
        },
        config(false, 'second', [], { TOKEN: 'echo' }),
      );
    });
  });
  it('does not register a connection rejected as busy before SDK acquisition', async () => {
    const client = new McpClient({ profile: 'local', limits: { concurrency: 1 } });
    await session(client, async (first) => {
      let finish: (value: unknown) => void = () => {
        throw new Error('request was not started');
      };
      sdkBoundary.request.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const pending = Effect.runPromise(client.listTools(first));
      await vi.waitFor(() => expect(client.usage().active).toBe(1));
      await expect(session(client, async () => undefined, config(false, 'second'))).rejects.toThrow('busy');
      finish({ tools: [definition()] });
      await pending;
      await expect(session(client, async () => undefined, config(false, 'second'))).resolves.toBeUndefined();
      expect(sdkBoundary.connect).toHaveBeenCalledTimes(2);
    });
    expect(client.usage().active).toBe(0);
  });
  it('does not return a discovery success after the owning scope closes', async () => {
    const client = new McpClient({ profile: 'local' });
    let pending: Promise<unknown> = Promise.resolve();
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    await session(client, async (value) => {
      pending = Effect.runPromise(client.listTools(value));
      void pending.catch(() => undefined);
    });
    await expect(pending).rejects.toThrow('invalid-session');
    expect(client.observations()).not.toContainEqual(expect.objectContaining({ stage: 'discover', status: 'success' }));
  });
  it('stops cursor cycles and finite page budgets', async () => {
    const cycle = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValue({ tools: [], nextCursor: 'same' });
    await expect(
      session(cycle, async (value) => {
        await Effect.runPromise(cycle.listTools(value));
      }),
    ).rejects.toThrow('discovery-cycle');
    const pages = new McpClient({ profile: 'local', limits: { pages: 1 } });
    await expect(
      session(pages, async (value) => {
        await Effect.runPromise(pages.listTools(value));
      }),
    ).rejects.toThrow('page-limit');
  });
  it('forwards validated arguments at the SDK boundary and validates structured output', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request
      .mockResolvedValueOnce({ tools: [definition()] })
      .mockResolvedValueOnce({ content: [], structuredContent: { value: 'answer' } });
    await session(client, async (value) => {
      await Effect.runPromise(client.listTools(value));
      expect(
        await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: { value: 'question' } })),
      ).toEqual({ status: 'success', content: [], structuredContent: { value: 'answer' }, redacted: false });
      expect(sdkBoundary.request).toHaveBeenLastCalledWith(
        { method: 'tools/call', params: { name: 'echo', arguments: { value: 'question' } } },
        expect.anything(),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });
  it('rejects invalid arguments before making an SDK request', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    await session(client, async (value) => {
      await Effect.runPromise(client.listTools(value));
      sdkBoundary.request.mockClear();
      await expect(
        Effect.runPromise(client.callTool(value, { name: 'echo', arguments: { value: 3 } })),
      ).rejects.toThrow('invalid-arguments');
      expect(sdkBoundary.request).not.toHaveBeenCalled();
    });
  });
  it.each([{ content: [] }, { content: [], structuredContent: { value: 3 } }])(
    'rejects missing or invalid structured results: %j',
    async (result) => {
      const client = new McpClient({ profile: 'local' });
      sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] }).mockResolvedValueOnce(result);
      await session(client, async (value) => {
        await Effect.runPromise(client.listTools(value));
        await expect(Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).rejects.toThrow(
          'invalid-result',
        );
      });
    },
  );
  it('distinguishes tool errors from thrown SDK failures and preserves optional warnings', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request
      .mockResolvedValueOnce({ tools: [definition()] })
      .mockResolvedValueOnce({ isError: true, content: [{ type: 'text', text: 'synthetic' }] })
      .mockRejectedValueOnce(new Error('synthetic-secret'));
    await session(
      client,
      async (value) => {
        await Effect.runPromise(client.listTools(value));
        expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).toMatchObject({
          status: 'tool-error',
        });
        await expect(Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).rejects.toThrow(
          'MCP operation-failed',
        );
        expect(client.readiness()).toEqual({ warnings: ['unit'], requiredCapabilityFailure: false });
      },
      config(false),
    );
  });
  it('redacts the transmitted bearer token and escaped credential strings from SDK results', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] }).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'quoted\\"secret token' }],
      structuredContent: { value: 'token' },
    });
    await session(
      client,
      async (value) => {
        await Effect.runPromise(client.listTools(value));
        expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).toEqual({
          status: 'success',
          redacted: true,
          content: [{ type: 'text', text: '[REDACTED] [REDACTED]' }],
          structuredContent: { value: '[REDACTED]' },
        });
      },
      config(true, 'unit', ['echo'], { Authorization: '  Bearer token  ', 'X-Key': 'quoted"secret' }),
    );
  });
  it('records unexpected SDK disconnects without exposing SDK error content', async () => {
    const client = new McpClient({ profile: 'local' });
    await session(client, async () => {
      const sdk = [...sdkBoundary.instances][0];
      if (sdk === undefined) throw new Error('missing SDK instance');
      sdk.onerror?.(new Error('synthetic-secret'));
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      expect(JSON.stringify(client.observations())).not.toContain('synthetic-secret');
    });
  });
  it('fails the scope on SDK cleanup failure without retaining raw errors', async () => {
    const client = new McpClient({ profile: 'local' });
    sdkBoundary.close.mockRejectedValueOnce(new Error('synthetic-secret'));
    await expect(session(client, async () => undefined)).rejects.toThrow('MCP cleanup-failed');
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it.each(['connectMs', 'callMs'] as const)(
    'honors a finite %s beyond multiple platform timer intervals',
    async (setting) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const duration = 4_294_967_400;
      let entered!: () => void;
      let release!: () => void;
      let observed: { signal: AbortSignal; timeout: number } | undefined;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const stall = async (...args: unknown[]) => {
        const options = args.at(-1) as { signal: AbortSignal; timeout: number };
        observed = options;
        await new Promise<void>((resolve, reject) => {
          release = resolve;
          options.signal.addEventListener('abort', () => reject(new Error('synthetic cancellation')), { once: true });
          entered();
        });
      };
      if (setting === 'connectMs') sdkBoundary.connect.mockImplementationOnce(stall);
      else sdkBoundary.request.mockImplementationOnce(stall);
      const client = new McpClient({ profile: 'local', limits: { [setting]: duration } });
      const pending = session(client, async (value) => {
        if (setting === 'callMs') await Effect.runPromise(client.listTools(value));
      });
      void pending.catch(() => undefined);
      try {
        await started;
        expect(observed?.timeout).toBe(2_147_483_647);
        await vi.advanceTimersByTimeAsync(1);
        expect(observed?.signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(duration - 2);
        expect(observed?.signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await expect(pending).rejects.toThrow('MCP operation-failed');
        expect(observed?.signal.aborted).toBe(true);
      } finally {
        release();
        await pending.catch(() => undefined);
      }
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('honors a large finite idle lifetime and cancels all timer segments at scope exit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const duration = 4_294_967_400;
    const client = new McpClient({ profile: 'local', limits: { lifetimeMs: duration } });
    await session(client, async () => {
      await vi.advanceTimersByTimeAsync(1);
      expect(client.readiness().requiredCapabilityFailure).toBe(false);
      await vi.advanceTimersByTimeAsync(duration - 2002);
      expect(client.readiness().requiredCapabilityFailure).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
    });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not expire idle shared sessions or calls at the former default timeouts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    sdkBoundary.request.mockResolvedValueOnce({ tools: [definition()] });
    const client = new McpClient({ profile: 'local' });
    await session(client, async (value) => {
      await Effect.runPromise(client.listTools(value));
      await vi.advanceTimersByTimeAsync(130_000);
      expect(client.readiness().requiredCapabilityFailure).toBe(false);
      sdkBoundary.request.mockImplementationOnce(async (...args) => {
        expect(args[2]).toMatchObject({ timeout: 2_147_483_647 });
        await new Promise<void>((resolve) => setTimeout(resolve, 61_000));
        return { content: [], structuredContent: { value: 'later' } };
      });
      const pending = Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }));
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await pending).toMatchObject({ status: 'success' });
    });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
  });
  it('detaches completed request deadlines instead of cancelling successful SDK requests later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), milliseconds);
      return controller.signal;
    });
    const client = new McpClient({ profile: 'local', limits: { callMs: 100, connectMs: 100, lifetimeMs: 1000 } });
    const cancelled = vi.fn();
    await session(client, async (value) => {
      sdkBoundary.request.mockImplementationOnce(async (...args) => {
        const options = args[2] as { signal: AbortSignal };
        expect(options.signal).toBeInstanceOf(AbortSignal);
        options.signal.addEventListener('abort', cancelled);
        return { tools: [definition()] };
      });
      await Effect.runPromise(client.listTools(value));
      await vi.advanceTimersByTimeAsync(101);
      expect(cancelled).not.toHaveBeenCalled();
      sdkBoundary.request.mockResolvedValueOnce({ content: [], structuredContent: { value: 'later' } });
      expect(await Effect.runPromise(client.callTool(value, { name: 'echo', arguments: {} }))).toMatchObject({
        status: 'success',
      });
    });
  });
  it('expires idle sessions using the same lifetime, with a reserved cleanup interval', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const client = new McpClient({ profile: 'local', limits: { lifetimeMs: 1000 } });
    await session(client, async (value) => {
      await vi.advanceTimersByTimeAsync(750);
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      await expect(Effect.runPromise(client.listTools(value))).rejects.toThrow('invalid-session');
    });
    expect(sdkBoundary.close).toHaveBeenCalledOnce();
  });
});
