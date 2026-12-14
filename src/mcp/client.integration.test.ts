import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server as HttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Effect } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpClient, type McpServerConfiguration, type McpSession } from './client.ts';
import { ToolAllowance, configuration } from './contracts.ts';
import { fixtureHandshake } from './handshake.fixture.ts';
import { fixtureHttp } from './http.fixture.ts';
import { compileSchema as compileSchemaEffect, jsonBytes } from './schema.ts';

const compileSchema = (...args: Parameters<typeof compileSchemaEffect>) => Effect.runSync(compileSchemaEffect(...args));
import { ToolDispatcher } from './tools.ts';

const roots: string[] = [];
const servers: HttpServer[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'redline-mcp-'));
  roots.push(root);
  return root;
}
const selected = ['echo', 'slow', 'failure', 'rpc_error', 'invalid', 'environment', 'spawn', 'large'];
function stdio(
  environment: Record<string, string> = {},
  id = 'fixture',
  executable = process.execPath,
): McpServerConfiguration {
  return {
    id,
    required: true,
    tools: selected.map((name) => ({ name, readOnly: true })),
    transport: {
      kind: 'stdio',
      executable,
      args: [resolve('src/mcp/stdio.fixture.mjs')],
      cwd: resolve('.'),
      environment,
      credentials: { TEST_SECRET: `synthetic-${id}-credential` },
    },
  };
}
async function connected<T>(
  client: McpClient,
  config: McpServerConfiguration,
  run: (session: McpSession) => Promise<T>,
): Promise<T> {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const session = yield* client.connect(config);
        return yield* Effect.tryPromise({ try: () => run(session), catch: (error) => error });
      }),
    ),
  );
}
async function http(mode = '', onHeaders?: (value: string | undefined) => void): Promise<string> {
  const fixture = await fixtureHttp({ mode }, mode === 'sse' ? 'sse' : 'json', onHeaders);
  servers.push(fixture.server);
  return fixture.url;
}
function httpConfig(url: string, id = 'http'): McpServerConfiguration {
  return {
    id,
    required: true,
    tools: selected.map((name) => ({ name, readOnly: true })),
    transport: { kind: 'http', url, headers: {}, credentials: { Authorization: `Bearer synthetic-${id}-credential` } },
  };
}
async function running(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux') return !(await readFile(`/proc/${pid}/stat`, 'utf8')).includes(') Z ');
    return true;
  } catch {
    return false;
  }
}
async function pidFile(path: string): Promise<number> {
  await expect.poll(async () => readFile(path, 'utf8').catch(() => ''), { timeout: 3000 }).not.toBe('');
  return Number(await readFile(path, 'utf8'));
}

it('keeps an in-flight call and its shared session usable after invalid arguments', async () => {
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fixture = await fixtureHttp({
    beforeCall: async () => {
      entered();
      await gate;
    },
  });
  servers.push(fixture.server);
  const client = new McpClient({ profile: 'local' });
  await connected(client, httpConfig(fixture.url), async (session) => {
    await Effect.runPromise(client.listTools(session));
    const pending = Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'valid' } }));
    void pending.catch(() => undefined);
    try {
      await started;
      await expect(
        Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 3 } })),
      ).rejects.toThrow('invalid-arguments');
    } finally {
      release();
    }
    await expect(pending).resolves.toMatchObject({ status: 'success', structuredContent: { value: 'valid' } });
    await expect(
      Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'after' } })),
    ).resolves.toMatchObject({ status: 'success' });
  });
});
describe('trusted MCP input boundaries', () => {
  it('provides an unsandboxed-access warning before any connection is opened', () => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    expect(client.securityWarnings()).toEqual([expect.stringContaining('not sandboxed')]);
    expect(client.usage().attempts).toBe(0);
    expect(client.observations()).toEqual([]);
  });
  it('rejects unknown fields, collisions, ambient credential placement and CI write permissions', () => {
    expect(() => configuration({ ...stdio(), extra: true }, 'local')).toThrow('invalid-input');
    expect(() => Reflect.construct(McpClient, [{ profile: ['untrusted-ci'] }])).toThrow('invalid-profile');
    const base = stdio();
    expect(() =>
      configuration(
        {
          ...base,
          tools: [
            { name: 'echo', readOnly: true },
            { name: 'echo', readOnly: true },
          ],
        },
        'local',
      ),
    ).toThrow('invalid-permission');
    expect(() => configuration({ ...base, tools: [{ name: 'echo', readOnly: false }] }, 'untrusted-ci')).toThrow(
      'profile-denied',
    );
    expect(() => configuration({ ...base, tools: [{ name: 'echo', readOnly: false }] }, 'local')).not.toThrow();
    const config = httpConfig('http://127.0.0.1:1/mcp');
    expect(() =>
      configuration(
        {
          ...config,
          transport: { kind: 'http', url: 'https://user:secret@example.invalid', headers: {}, credentials: {} },
        },
        'local',
      ),
    ).toThrow('invalid-destination');
    expect(() =>
      configuration(
        { ...config, transport: { kind: 'http', url: 'file:///tmp/server', headers: {}, credentials: {} } },
        'local',
      ),
    ).toThrow('invalid-destination');
    expect(() =>
      configuration(
        {
          ...config,
          transport: {
            kind: 'http',
            url: 'http://localhost',
            headers: { Authorization: 'not-allowed-here' },
            credentials: {},
          },
        },
        'local',
      ),
    ).toThrow('credential-placement');
  });
  it('redacts literal credentials once without rewriting its replacement marker', () => {
    const allowance = new ToolAllowance({ messageBytes: 1024 });
    allowance.register({ first: 'x', second: 'R', third: 'a.*b' });
    expect(allowance.redact('x and a.*b')).toBe('[REDACTED] and [REDACTED]');
    expect(allowance.redact('aZZb')).toBe('aZZb');
    expect(() => allowance.redact('x'.repeat(512))).toThrow('byte-limit');
  });
  it('rejects unsafe limits, non-JSON values, nesting and executable schema features', () => {
    expect(() => new ToolAllowance({ attempts: 0 })).toThrow('invalid-limits');
    expect(() => new ToolAllowance({ callMs: NaN })).toThrow('invalid-limits');
    const cyclic: { next?: unknown } = {};
    cyclic.next = cyclic;
    expect(() => jsonBytes(cyclic, 1000)).toThrow('invalid-json');
    expect(() => jsonBytes({ value: () => undefined }, 1000)).toThrow('invalid-json');
    expect(() => compileSchema({ type: 'object', patternProperties: {} }, 1000)).toThrow('unsupported-schema');
    expect(() => compileSchema({ type: 'object', $ref: 'https://invalid.test/schema' }, 1000)).toThrow(
      'unsupported-schema',
    );
    expect(() => compileSchema({ type: 'object', required: 'invalid' }, 1000)).toThrow('invalid-schema');
    expect(() => new ToolAllowance({ messageBytes: Infinity })).toThrow('invalid-limits');
  });
});

describe('McpClient public input and session contracts', () => {
  const stdioTransport = {
    kind: 'stdio',
    executable: process.execPath,
    args: [resolve('src/mcp/stdio.fixture.mjs')],
    cwd: resolve('.'),
    environment: {},
    credentials: {},
  };
  const httpTransport = { kind: 'http', url: 'http://127.0.0.1:1/mcp', headers: {}, credentials: {} };
  const base = { id: 'fixture', required: true, tools: [{ name: 'echo', readOnly: true }], transport: stdioTransport };
  it.each([
    { label: 'unknown settings', input: { ...base, extra: true }, code: 'invalid-input' },
    { label: 'invalid IDs', input: { ...base, id: 'not a valid ID' }, code: 'invalid-name' },
    { label: 'missing required status', input: { ...base, required: undefined }, code: 'invalid-json' },
    {
      label: 'duplicate permissions',
      input: { ...base, tools: [...base.tools, { name: 'echo', readOnly: true }] },
      code: 'invalid-permission',
    },
    {
      label: 'CI write permissions',
      input: { ...base, tools: [{ name: 'echo', readOnly: false }] },
      code: 'profile-denied',
    },
    {
      label: 'relative executables',
      input: { ...base, transport: { ...stdioTransport, executable: 'node' } },
      code: 'invalid-input',
    },
    {
      label: 'relative working directories',
      input: { ...base, transport: { ...stdioTransport, cwd: '.' } },
      code: 'invalid-input',
    },
    {
      label: 'non-array arguments',
      input: { ...base, transport: { ...stdioTransport, args: 'fixture' } },
      code: 'invalid-input',
    },
    {
      label: 'invalid environment names',
      input: { ...base, transport: { ...stdioTransport, environment: { 'bad=name': 'x' } } },
      code: 'invalid-environment',
    },
    {
      label: 'credential collisions',
      input: {
        ...base,
        transport: { ...stdioTransport, environment: { TOKEN: 'public' }, credentials: { TOKEN: 'private' } },
      },
      code: 'credential-collision',
    },
    { label: 'unknown transports', input: { ...base, transport: { kind: 'shell' } }, code: 'invalid-transport' },
    {
      label: 'unknown transport settings',
      input: { ...base, transport: { ...stdioTransport, shell: true } },
      code: 'invalid-input',
    },
    {
      label: 'URL fragments',
      input: { ...base, transport: { ...httpTransport, url: 'http://127.0.0.1:1/mcp#fragment' } },
      code: 'invalid-destination',
    },
    {
      label: 'duplicate header casing',
      input: {
        ...base,
        transport: { ...httpTransport, headers: { 'x-test': 'public' }, credentials: { 'X-Test': 'private' } },
      },
      code: 'invalid-header',
    },
    {
      label: 'header injection',
      input: { ...base, transport: { ...httpTransport, credentials: { Authorization: 'Bearer x\r\ninjected: x' } } },
      code: 'invalid-header',
    },
    {
      label: 'reserved protocol headers',
      input: { ...base, transport: { ...httpTransport, headers: { 'Mcp-Session-Id': 'forged' } } },
      code: 'invalid-header',
    },
    {
      label: 'URL userinfo',
      input: { ...base, transport: { ...httpTransport, url: 'http://user:synthetic@127.0.0.1:1/mcp' } },
      code: 'invalid-destination',
    },
  ])('rejects $label before opening a transport', async ({ input, code }) => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    await expect(Effect.runPromise(Effect.scoped(client.connect(input)))).rejects.toThrow(code);
    expect(client.usage().attempts).toBe(0);
    expect(client.observations()).toEqual([]);
  });
  it.each([
    { profile: 'local', extra: true },
    { profile: 'unknown' },
    { profile: 'local', limits: { attempts: 0 } },
    { profile: 'local', limits: { callMs: 0.5 } },
    { profile: 'local', limits: { unknown: 1 } },
    { profile: 'local', limits: null },
    { profile: 'local', limits: { connections: 0 } },
  ])('rejects malformed runtime options without connecting: %j', (options) => {
    expect(() => Reflect.construct(McpClient, [options])).toThrow('MCP');
  });
  it('rejects cyclic configuration without starting any connection', async () => {
    const client = new McpClient({ profile: 'local' });
    const input: Record<string, unknown> = { ...base };
    input.self = input;
    await expect(Effect.runPromise(Effect.scoped(client.connect(input)))).rejects.toThrow('invalid-json');
    expect(client.usage().attempts).toBe(0);
  });
  it('rejects over-deep arguments before they reach the tool server', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async (session) => {
      await Effect.runPromise(client.listTools(session));
      let arguments_: Record<string, unknown> = {};
      for (let depth = 0; depth < 34; depth++) arguments_ = { value: arguments_ };
      const before = client.usage().bytes;
      await expect(
        Effect.runPromise(client.callTool(session, { name: 'environment', arguments: arguments_ })),
      ).rejects.toThrow('json-depth');
      expect(client.usage().bytes).toBe(before);
    });
  });
  it('counts every shared acyclic argument occurrence toward a caller-selected byte limit', async () => {
    const client = new McpClient({ profile: 'local', limits: { argumentBytes: 65536 } });
    await connected(client, stdio(), async (session) => {
      await Effect.runPromise(client.listTools(session));
      const shared = { payload: 'z'.repeat(20_000) };
      const before = client.usage().bytes;
      await expect(
        Effect.runPromise(
          client.callTool(session, {
            name: 'environment',
            arguments: {
              first: shared,
              second: shared,
              third: shared,
              fourth: shared,
            },
          }),
        ),
      ).rejects.toThrow('byte-limit');
      expect(client.usage().bytes).toBe(before);
    });
  });
  it('rejects forged, foreign and finalized sessions through the public API', async () => {
    const client = new McpClient({ profile: 'local' });
    const other = new McpClient({ profile: 'local' });
    let finalized: McpSession | undefined;
    await connected(client, stdio(), async (session) => {
      finalized = session;
      await expect(Effect.runPromise(client.listTools({ connectionId: session.connectionId }))).rejects.toThrow(
        'invalid-session',
      );
      await expect(Effect.runPromise(other.listTools(session))).rejects.toThrow('invalid-session');
    });
    await expect(Effect.runPromise(client.listTools(finalized))).rejects.toThrow('invalid-session');
    await expect(Effect.runPromise(client.callTool(finalized, { name: 'echo', arguments: {} }))).rejects.toThrow(
      'invalid-session',
    );
  });
  it('accepts shared JSON-serializable configuration values without treating them as cycles', async () => {
    const client = new McpClient({ profile: 'local' });
    const config = stdio();
    if (config.transport.kind !== 'stdio') throw new Error('expected stdio fixture');
    const empty = {};
    await connected(
      client,
      { ...config, transport: { ...config.transport, environment: empty, credentials: empty } },
      async (session) => {
        expect(await Effect.runPromise(client.listTools(session))).toHaveLength(8);
      },
    );
  });
  it('requires discovery before calling a selected tool', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async (session) => {
      await expect(Effect.runPromise(client.callTool(session, { name: 'echo', arguments: {} }))).rejects.toThrow(
        'discovery-required',
      );
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('returns defensive cached catalogs and observations without rediscovery attempts', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async (session) => {
      const first = await Effect.runPromise(client.listTools(session));
      const definition = first[0];
      if (definition === undefined) throw new Error('missing fixture tool');
      Reflect.set(definition, 'name', 'forged');
      const event = client.observations()[0];
      if (event === undefined) throw new Error('missing observation');
      Reflect.set(event, 'status', 'forged');
      expect((await Effect.runPromise(client.listTools(session)))[0]?.name).toBe('echo');
      expect(client.observations()[0]?.status).toBe('attempted');
      expect(client.usage().attempts).toBe(3);
    });
  });
  it('keeps tool errors observable without poisoning the connection or hiding optional warnings', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, { ...stdio(), required: false }, async (session) => {
      await Effect.runPromise(client.listTools(session));
      expect(
        await Effect.runPromise(client.callTool(session, { name: 'failure', arguments: { value: 'synthetic error' } })),
      ).toMatchObject({ status: 'tool-error' });
      expect(
        await Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'still available' } })),
      ).toMatchObject({ status: 'success', structuredContent: { value: 'still available' } });
      expect(client.readiness()).toEqual({ warnings: ['fixture'], requiredCapabilityFailure: false });
    });
  });
  it('dispatches identical external tool names by trusted connection ID', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_SELECTED: 'one' }, 'one'), async (one) => {
      await connected(client, stdio({ TEST_SELECTED: 'two' }, 'two'), async (two) => {
        await Effect.runPromise(client.listTools(one));
        await Effect.runPromise(client.listTools(two));
        const dispatcher = new ToolDispatcher();
        const context = {
          mcp: client,
          sessions: new Map([
            ['one', one],
            ['two', two],
          ]),
          capture: { sourceDirectory: '/unused', reviewDirectory: '/unused', dispose: async () => undefined },
        };
        for (const connectionId of ['one', 'two']) {
          const result = await Effect.runPromise(
            Effect.scoped(dispatcher.call({ kind: 'mcp', connectionId, name: 'environment', arguments: {} }, context)),
          );
          expect(result.content).toEqual([
            { type: 'text', text: `{"TEST_SECRET":"[REDACTED]","TEST_SELECTED":"${connectionId}"}` },
          ]);
        }
      });
    });
  });
});

describe('real stdio MCP children', () => {
  it.each(['node', 'bun'])('discovers both pages and validates calls with a real %s child', async (runtime) => {
    const executable =
      runtime === 'node' ? process.execPath : execFileSync('which', ['bun'], { encoding: 'utf8' }).trim();
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({}, 'fixture', executable), async (session) => {
      const catalog = await Effect.runPromise(client.listTools(session));
      expect(catalog.map((tool) => tool.name)).toEqual(selected);
      const result = await Effect.runPromise(
        client.callTool(session, { name: 'echo', arguments: { value: 'exact\nsource\r\n' } }),
      );
      expect(result).toMatchObject({
        status: 'success',
        structuredContent: { value: 'exact\nsource\r\n' },
        redacted: false,
      });
      expect(client.observations().map((event) => [event.stage, event.status])).toEqual([
        ['connect', 'attempted'],
        ['connect', 'success'],
        ['discover', 'attempted'],
        ['discover', 'success'],
        ['call', 'attempted'],
        ['call', 'success'],
      ]);
      expect(client.usage().active).toBe(0);
      expect(client.securityWarnings()).toEqual([expect.stringContaining('not sandboxed')]);
    });
    expect(client.usage().active).toBe(0);
  });
  it('uses only the selected environment and redacts selected credentials from results', async () => {
    vi.stubEnv('AMBIENT_SENTINEL', 'must-not-be-inherited');
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_SELECTED: 'explicit' }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      const result = await Effect.runPromise(client.callTool(session, { name: 'environment', arguments: {} }));
      const serialized = JSON.stringify(result);
      expect(serialized).toContain('[REDACTED]');
      expect(serialized).toContain('explicit');
      expect(serialized).not.toContain('must-not-be-inherited');
      expect(serialized).not.toContain('synthetic-fixture-credential');
      expect(serialized).not.toContain('HOME');
      expect(result.redacted).toBe(true);
    });
  });
  it('redacts selected credentials inside JSON-escaped tool text', async () => {
    const client = new McpClient({ profile: 'local' });
    const config = stdio();
    await connected(
      client,
      {
        ...config,
        transport: { ...config.transport, credentials: { TEST_SECRET: 'synthetic "quoted" \\ fixture\ncredential' } },
      },
      async (session) => {
        await Effect.runPromise(client.listTools(session));
        const result = await Effect.runPromise(client.callTool(session, { name: 'environment', arguments: {} }));
        expect(result).toMatchObject({
          redacted: true,
          content: [{ type: 'text', text: '{"TEST_SECRET":"[REDACTED]"}' }],
        });
      },
    );
  });
  it.each([
    ['collision', 'tool-collision'],
    ['bad-schema', 'unsupported-schema'],
    ['invalid-schema', 'invalid-schema'],
    ['huge-schema', 'byte-limit'],
    ['cycle', 'discovery-cycle'],
    ['pages', 'page-limit'],
    ['task-required', 'unsupported-task-tool'],
    ['bad-output-schema', 'unsupported-schema'],
    ['invalid-name', 'invalid-name'],
    ['wrong-dialect', 'unsupported-schema'],
  ])('rejects %s discovery without a usable partial catalog', async (mode, error) => {
    const client = new McpClient({ profile: 'local', limits: { pages: 3, schemaBytes: 65536 } });
    await expect(
      connected(client, stdio({ TEST_MODE: mode }), (session) => Effect.runPromise(client.listTools(session))),
    ).rejects.toThrow(error);
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('reuses one stdio session for results beyond the former message and aggregate byte caps', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async (session) => {
      await Effect.runPromise(client.listTools(session));
      for (let index = 0; index < 9; index++) {
        const result = await Effect.runPromise(client.callTool(session, { name: 'large', arguments: {} }));
        expect(result.status).toBe('success');
        expect(JSON.stringify(result.content).length).toBeGreaterThan(2_000_000);
      }
      expect(client.usage().bytes).toBeGreaterThan(16_777_216);
    });
    expect(client.usage().active).toBe(0);
  });
  it('accepts qualified connection and tool names', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(
      client,
      { ...stdio({ TEST_MODE: 'namespaced' }, 'vendor.connection'), tools: [{ name: 'vendor.echo', readOnly: true }] },
      async (session) => {
        expect((await Effect.runPromise(client.listTools(session)))[0]?.name).toBe('vendor.echo');
        expect(
          await Effect.runPromise(client.callTool(session, { name: 'vendor.echo', arguments: { value: 'qualified' } })),
        ).toMatchObject({ status: 'success', structuredContent: { value: 'qualified' } });
      },
    );
  });
  it('validates supported constraints at their allowed boundaries', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(
      client,
      { ...stdio({ TEST_MODE: 'constraints' }, 'constraints'), tools: [{ name: 'validate', readOnly: true }] },
      async (session) => {
        await Effect.runPromise(client.listTools(session));
        expect(
          await Effect.runPromise(
            client.callTool(session, {
              name: 'validate',
              arguments: { mode: 'strict', tag: 'fixed', values: [0, 10], enabled: false },
            }),
          ),
        ).toMatchObject({ status: 'success' });
      },
    );
  });
  it.each([
    { mode: 'unknown' },
    { tag: 'other' },
    { values: [] },
    { values: [-2] },
    { values: [12] },
    { values: [1] },
    { values: [0, 2, 4] },
    { enabled: 'true' },
    { extra: true },
  ])('rejects arguments that violate the discovered constraints: %j', async (override) => {
    const client = new McpClient({ profile: 'local' });
    await connected(
      client,
      { ...stdio({ TEST_MODE: 'constraints' }), tools: [{ name: 'validate', readOnly: true }] },
      async (session) => {
        await Effect.runPromise(client.listTools(session));
        await expect(
          Effect.runPromise(
            client.callTool(session, {
              name: 'validate',
              arguments: {
                mode: 'safe',
                tag: 'fixed',
                values: [2],
                enabled: true,
                ...override,
              },
            }),
          ),
        ).rejects.toThrow('invalid-arguments');
      },
    );
  });
  it.each([
    ['missing-output', 'echo', 'invalid-result'],
    ['bad-result', 'echo', 'operation-failed'],
    ['deep-result', 'environment', 'MCP'],
  ])('rejects %s tool results instead of exposing invalid content', async (mode, name, code) => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_MODE: mode }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      await expect(Effect.runPromise(client.callTool(session, { name, arguments: {} }))).rejects.toThrow(code);
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('accepts bounded structured results when no output schema is declared', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_MODE: 'shallow-result' }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      expect(await Effect.runPromise(client.callTool(session, { name: 'environment', arguments: {} }))).toMatchObject({
        status: 'success',
        structuredContent: { nested: { nested: {} } },
      });
    });
  });
  it('rejects output that exceeds its message bound only after credential redaction', async () => {
    const client = new McpClient({ profile: 'local', limits: { messageBytes: 50_000 } });
    const config = stdio();
    await connected(
      client,
      { ...config, transport: { ...config.transport, credentials: { TEST_SECRET: '~' } } },
      async (session) => {
        await Effect.runPromise(client.listTools(session));
        await expect(
          Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: '~'.repeat(10_000) } })),
        ).rejects.toThrow('byte-limit');
      },
    );
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('redacts selected credentials in structured keys and captured-source results without rewriting the capture', async () => {
    const client = new McpClient({ profile: 'local' });
    const root = await directory();
    const source = join(root, 'example.txt');
    const original = 'credential=synthetic-fixture-credential\n';
    await writeFile(source, original);
    await connected(client, stdio({ TEST_MODE: 'secret-keys' }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      expect(await Effect.runPromise(client.callTool(session, { name: 'environment', arguments: {} }))).toMatchObject({
        redacted: true,
        structuredContent: { '[REDACTED]': 'visible' },
      });
      const result = await Effect.runPromise(
        Effect.scoped(
          new ToolDispatcher().call(
            { kind: 'capture', name: 'read_file', arguments: { path: 'example.txt', startLine: 1, endLine: 1 } },
            {
              mcp: client,
              sessions: new Map(),
              capture: { sourceDirectory: root, reviewDirectory: root, dispose: async () => undefined },
            },
          ),
        ),
      );
      expect(result).toMatchObject({ redacted: true, content: { text: 'credential=[REDACTED]\n' } });
      expect(await readFile(source, 'utf8')).toBe(original);
    });
  });
  it.each(['invalid-arguments', 'invalid-result', 'tool-denied'])('enforces %s', async (expected) => {
    const client = new McpClient({ profile: 'local' });
    const config = stdio();
    await expect(
      connected(client, { ...config, tools: config.tools.filter((tool) => tool.name !== 'spawn') }, async (session) => {
        await Effect.runPromise(client.listTools(session));
        return Effect.runPromise(
          client.callTool(
            session,
            expected === 'invalid-arguments'
              ? { name: 'echo', arguments: { unexpected: true } }
              : { name: expected === 'invalid-result' ? 'invalid' : 'spawn', arguments: {} },
          ),
        );
      }),
    ).rejects.toThrow(expected);
  });
  it('distinguishes tool errors from transport errors and never exposes raw SDK errors', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async (session) => {
      await Effect.runPromise(client.listTools(session));
      expect(
        await Effect.runPromise(
          client.callTool(session, { name: 'failure', arguments: { value: 'synthetic-fixture-credential' } }),
        ),
      ).toMatchObject({ status: 'tool-error', redacted: true });
      await expect(
        Effect.runPromise(
          client.callTool(session, { name: 'rpc_error', arguments: { value: 'synthetic-fixture-credential' } }),
        ),
      ).rejects.toThrow('MCP operation-failed');
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
    expect(JSON.stringify(client.observations())).not.toContain('credential');
  });
  it('redacts discovery metadata and rejects missing selected tools', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(
      client,
      { ...stdio({ TEST_MODE: 'redact-catalog' }), tools: [{ name: 'echo', readOnly: true }] },
      async (session) => {
        const catalog = await Effect.runPromise(client.listTools(session));
        expect(catalog[0]?.description).toBe('[REDACTED]');
      },
    );
    const missing = new McpClient({ profile: 'local' });
    await expect(
      connected(missing, { ...stdio(), tools: [{ name: 'not-present', readOnly: true }] }, (session) =>
        Effect.runPromise(missing.listTools(session)),
      ),
    ).rejects.toThrow('missing-tool');
  });
  it('reports an unexpected idle disconnect as required-capability failure', async () => {
    const root = await directory();
    const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_PID_FILE: file }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      process.kill(await pidFile(file), 'SIGTERM');
      await expect.poll(() => client.readiness().requiredCapabilityFailure, { timeout: 2000 }).toBe(true);
    });
  });
  it('records optional failures as warnings and required failures as incomplete readiness', async () => {
    const client = new McpClient({ profile: 'local' });
    await expect(
      connected(
        client,
        {
          ...stdio(),
          required: false,
          transport: {
            kind: 'stdio',
            executable: '/nonexistent/redline-mcp-fixture',
            args: [],
            cwd: resolve('.'),
            environment: {},
            credentials: {},
          },
        },
        async () => undefined,
      ),
    ).rejects.toThrow('MCP');
    expect(client.readiness()).toEqual({ warnings: ['fixture'], requiredCapabilityFailure: false });
  });
  it('cleans the owned process group, including a real grandchild, on scope exit', async () => {
    const root = await directory();
    const parentFile = join(root, 'parent');
    const grandFile = join(root, 'grand');
    const client = new McpClient({ profile: 'local' });
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: {}, stdio: 'ignore' });
    const unrelatedExit = new Promise<void>((resolve) => unrelated.once('exit', () => resolve()));
    await new Promise<void>((resolve) => unrelated.once('spawn', resolve));
    try {
      await connected(client, stdio({ TEST_PID_FILE: parentFile, TEST_GRANDPID_FILE: grandFile }), async (session) => {
        await Effect.runPromise(client.listTools(session));
        await Effect.runPromise(client.callTool(session, { name: 'spawn', arguments: {} }));
        expect(await running(await pidFile(parentFile))).toBe(true);
      });
      const parent = await pidFile(parentFile);
      const grand = await pidFile(grandFile);
      await expect.poll(() => running(parent), { timeout: 2000 }).toBe(false);
      await expect.poll(() => running(grand), { timeout: 2000 }).toBe(false);
      expect(unrelated.pid === undefined ? false : await running(unrelated.pid)).toBe(true);
    } finally {
      unrelated.kill('SIGKILL');
      await unrelatedExit;
    }
  });
  it('escalates cleanup when a real child ignores TERM', async () => {
    const root = await directory();
    const file = join(root, 'pid');
    const termFile = join(root, 'term');
    const client = new McpClient({ profile: 'local' });
    await connected(
      client,
      stdio({ TEST_MODE: 'ignore-term', TEST_PID_FILE: file, TEST_TERM_FILE: termFile }),
      async (session) => {
        await Effect.runPromise(client.listTools(session));
      },
    );
    expect(await readFile(termFile, 'utf8')).toBe('ignored');
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
  });
  it('cancels a real in-flight call and closes its child', async () => {
    const root = await directory();
    const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local' });
    await expect(
      connected(client, stdio({ TEST_PID_FILE: file }), async (session) => {
        await Effect.runPromise(client.listTools(session));
        const abort = new AbortController();
        const call = Effect.runPromise(client.callTool(session, { name: 'slow', arguments: { delay: 5000 } }), {
          signal: abort.signal,
        });
        await expect
          .poll(() => client.observations().some((event) => event.stage === 'call' && event.status === 'attempted'))
          .toBe(true);
        abort.abort();
        return call;
      }),
    ).rejects.toThrow();
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
    expect(client.usage().active).toBe(0);
  });
  it.each(['hang-connect', 'hang-discovery'])('cancels %s without leaving owned child work active', async (mode) => {
    const root = await directory();
    const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local' });
    const abort = new AbortController();
    const pending = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* client.connect(stdio({ TEST_MODE: mode, TEST_PID_FILE: file }));
          return yield* client.listTools(session);
        }),
      ),
      { signal: abort.signal },
    );
    void pending.catch(() => undefined);
    try {
      const pid = await pidFile(file);
      const stage = mode === 'hang-discovery' ? 'discover' : 'connect';
      await expect
        .poll(() => client.observations().some((event) => event.stage === stage && event.status === 'attempted'))
        .toBe(true);
      abort.abort();
      await expect(pending).rejects.toThrow();
      await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
      await expect.poll(() => client.usage().active).toBe(0);
    } finally {
      abort.abort();
      await pending.catch(() => undefined);
    }
  });
  it.each(['hang-connect', 'overflow', 'stderr-overflow'])('bounds %s and reaps its real child', async (mode) => {
    const root = await directory();
    const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local', limits: { connectMs: 800, transportBytes: 100_000 } });
    await expect(
      connected(client, stdio({ TEST_MODE: mode, TEST_PID_FILE: file }), async () => undefined),
    ).rejects.toThrow('MCP');
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
  });
  it('bounds discovery time, catalog size, tool count, arguments and results', async () => {
    for (const limits of [{ catalogBytes: 100 }, { tools: 1 }, { messageBytes: 4096 }]) {
      const client = new McpClient({ profile: 'local', limits });
      await expect(
        connected(client, stdio(), async (session) => {
          await Effect.runPromise(client.listTools(session));
          return Effect.runPromise(
            client.callTool(session, { name: 'large', arguments: { value: 'value exceeds ten bytes' } }),
          );
        }),
      ).rejects.toThrow('MCP');
    }
    const argumentsClient = new McpClient({ profile: 'local', limits: { argumentBytes: 4096 } });
    await connected(argumentsClient, stdio(), async (session) => {
      await Effect.runPromise(argumentsClient.listTools(session));
      await expect(
        Effect.runPromise(argumentsClient.callTool(session, { name: 'echo', arguments: { value: 'x'.repeat(4096) } })),
      ).rejects.toThrow('byte-limit');
    });
    const client = new McpClient({ profile: 'local', limits: { callMs: 50 } });
    await expect(
      connected(client, stdio({ TEST_MODE: 'hang-discovery' }), (session) =>
        Effect.runPromise(client.listTools(session)),
      ),
    ).rejects.toThrow('MCP');
  });
  it('accepts captured-source calls with finite durations beyond AbortSignal timer ranges', async () => {
    const root = await directory();
    await writeFile(join(root, 'example.ts'), 'captured source\n');
    const client = new McpClient({ profile: 'local', limits: { callMs: 4_294_967_400 } });
    const result = await Effect.runPromise(
      client.callCapturedTool(
        { sourceDirectory: root, reviewDirectory: root, dispose: async () => undefined },
        { name: 'read_file', arguments: { path: 'example.ts', startLine: 1, endLine: 1 } },
      ),
    );
    expect(result).toMatchObject({ status: 'success', content: { text: 'captured source\n' } });
    expect(client.usage().active).toBe(0);
  });
  it('rejects concurrent work immediately across MCP and captured-source operations', async () => {
    const client = new McpClient({ profile: 'local', limits: { concurrency: 1 } });
    await connected(client, stdio(), async (session) => {
      await Effect.runPromise(client.listTools(session));
      const abort = new AbortController();
      const slow = Effect.runPromise(client.callTool(session, { name: 'slow', arguments: { delay: 5000 } }), {
        signal: abort.signal,
      });
      const completion = slow.catch(() => undefined);
      try {
        await expect.poll(() => client.usage().active).toBe(1);
        await expect(Effect.runPromise(client.callTool(session, { name: 'echo', arguments: {} }))).rejects.toThrow(
          'busy',
        );
        await expect(
          Effect.runPromise(
            client.callCapturedTool(
              { sourceDirectory: '/unused', reviewDirectory: '/unused', dispose: async () => undefined },
              { name: 'list_files', arguments: { prefix: '', limit: 1 } },
            ),
          ),
        ).rejects.toThrow('busy');
      } finally {
        abort.abort();
        await completion;
      }
    });
    expect(client.usage().active).toBe(0);
  });
  it('closes idle children at the shared lifetime deadline and reports incomplete readiness', async () => {
    const root = await directory();
    const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local', limits: { lifetimeMs: 1000 } });
    await connected(client, stdio({ TEST_PID_FILE: file }), async (session) => {
      await Effect.runPromise(client.listTools(session));
      const pid = await pidFile(file);
      await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      await expect(Effect.runPromise(client.listTools(session))).rejects.toThrow('invalid-session');
    });
  });
  it('shares the aggregate byte allowance across distinct connections', async () => {
    const client = new McpClient({ profile: 'local', limits: { transportBytes: 150_000 } });
    await connected(client, stdio({}, 'one'), async (one) => {
      await connected(client, stdio({}, 'two'), async (two) => {
        await Effect.runPromise(client.listTools(one));
        await Effect.runPromise(client.listTools(two));
        const arguments_ = { value: 'z'.repeat(30_000) };
        expect(await Effect.runPromise(client.callTool(one, { name: 'echo', arguments: arguments_ }))).toMatchObject({
          status: 'success',
        });
        await expect(Effect.runPromise(client.callTool(two, { name: 'echo', arguments: arguments_ }))).rejects.toThrow(
          'MCP',
        );
        expect(client.usage().bytes).toBeGreaterThan(150_000);
      });
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it('shares attempt and connection caps across sessions without name collisions', async () => {
    const client = new McpClient({ profile: 'local', limits: { connections: 2, attempts: 6 } });
    await connected(client, stdio({}, 'one'), async (first) => {
      await connected(client, stdio({}, 'two'), async (second) => {
        await Effect.runPromise(client.listTools(first));
        await Effect.runPromise(client.listTools(second));
        await expect(Effect.runPromise(client.callTool(first, { name: 'echo', arguments: {} }))).rejects.toThrow(
          'attempt-limit',
        );
        await expect(connected(client, stdio({}, 'one'), async () => undefined)).rejects.toThrow(
          'connection-collision',
        );
        await expect(connected(client, stdio({}, 'three'), async () => undefined)).rejects.toThrow('connection-limit');
      });
    });
    expect(client.usage().attempts).toBe(6);
  });
});

describe('loopback Streamable HTTP MCP', () => {
  it.each([false, true])('bounds the complete HTTP handshake when initialized stalls: %s', async (stallInitialized) => {
    const fixture = await fixtureHandshake({ stallInitialized });
    servers.push(fixture.server);
    const client = new McpClient({ profile: 'local', limits: { connectMs: 150, lifetimeMs: 2000 } });
    const stop = new AbortController();
    const fallback = setTimeout(() => stop.abort(), 1000);
    try {
      const pending = Effect.runPromise(Effect.scoped(client.connect(httpConfig(fixture.url))), {
        signal: stop.signal,
      });
      const outcome = await pending.then(
        (session) => ({ success: true, session }),
        (error) => ({ success: false, isError: error instanceof Error }),
      );
      expect(outcome).toMatchObject(
        stallInitialized ? { success: false, isError: true } : { success: true, session: { connectionId: 'http' } },
      );
      expect(fixture.requests.some((request) => request.rpcMethod === 'notifications/initialized')).toBe(true);
      expect(stop.signal.aborted).toBe(false);
      expect(client.usage().active).toBe(0);
    } finally {
      clearTimeout(fallback);
      stop.abort();
    }
  });
  it.each(['', 'sse'])('uses the real SDK over bounded HTTP %s responses', async (mode) => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    await connected(client, httpConfig(await http(mode)), async (session) => {
      expect(await Effect.runPromise(client.listTools(session))).toHaveLength(8);
      expect(
        await Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'loopback' } })),
      ).toMatchObject({ status: 'success', structuredContent: { value: 'loopback' } });
    });
  });
  it.each([204, 405, 500, 'stall'] as const)(
    'bounds owned HTTP session termination with DELETE response %s',
    async (deleteStatus) => {
      const fixture = await fixtureHandshake({ deleteStatus });
      servers.push(fixture.server);
      const client = new McpClient({ profile: 'local', limits: { lifetimeMs: 2000 } });
      const closing = connected(client, httpConfig(fixture.url), async () => undefined);
      const outcome = await closing.then(
        (value) => ({ value }),
        (error) => ({ errorMessage: error instanceof Error ? error.message : null }),
      );
      const cleanupError = expect.stringContaining('cleanup-failed');
      expect(outcome).toEqual(
        deleteStatus === 500 || deleteStatus === 'stall' ? { errorMessage: cleanupError } : { value: undefined },
      );
      const requests = fixture.requests.filter((request) => request.method === 'DELETE');
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        sessionId: 'synthetic-session',
        authorization: 'Bearer synthetic-http-credential',
      });
      await expect.poll(() => requests[0]?.closed).toBe(true);
      expect(client.usage().active).toBe(0);
    },
  );
  it('redacts a selected bearer token when a tool returns it without the scheme', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, httpConfig(await http()), async (session) => {
      await Effect.runPromise(client.listTools(session));
      const result = await Effect.runPromise(
        client.callTool(session, { name: 'echo', arguments: { value: 'synthetic-http-credential' } }),
      );
      expect(result).toMatchObject({
        redacted: true,
        content: [{ type: 'text', text: '[REDACTED]' }],
        structuredContent: { value: '[REDACTED]' },
      });
    });
  });
  it.each(['authorization', 'api-key'] as const)(
    'redacts the normalized %s credential actually sent as an HTTP header',
    async (kind) => {
      const credentials: Record<string, string> =
        kind === 'authorization'
          ? { Authorization: '  Bearer synthetic-trimmed-token  ' }
          : { 'X-API-Key': '  synthetic-trimmed-token  ' };
      const client = new McpClient({ profile: 'local' });
      const received: (string | string[] | undefined)[] = [];
      const fixture = await fixtureHttp();
      servers.push(fixture.server);
      fixture.server.on('request', (request) => {
        received.push(request.headers[kind === 'authorization' ? 'authorization' : 'x-api-key']);
      });
      const config = httpConfig(fixture.url);
      await connected(client, { ...config, transport: { ...config.transport, credentials } }, async (session) => {
        await Effect.runPromise(client.listTools(session));
        const result = await Effect.runPromise(
          client.callTool(session, { name: 'echo', arguments: { value: 'synthetic-trimmed-token' } }),
        );
        expect(result).toMatchObject({
          redacted: true,
          content: [{ type: 'text', text: '[REDACTED]' }],
          structuredContent: { value: '[REDACTED]' },
        });
      });
      expect(received.length).toBeGreaterThan(0);
      expect(new Set(received)).toEqual(
        new Set([kind === 'authorization' ? 'Bearer synthetic-trimmed-token' : 'synthetic-trimmed-token']),
      );
    },
  );
  it.each([
    ['collision', 'tool-collision'],
    ['cycle', 'discovery-cycle'],
    ['pages', 'page-limit'],
    ['bad-schema', 'unsupported-schema'],
    ['bad-output-schema', 'unsupported-schema'],
    ['task-required', 'unsupported-task-tool'],
  ])('rejects HTTP %s catalogs without exposing partial discovery', async (mode, code) => {
    const client = new McpClient({ profile: 'local', limits: { pages: 2 } });
    await expect(
      connected(client, httpConfig(await http(mode)), (session) => Effect.runPromise(client.listTools(session))),
    ).rejects.toThrow(code);
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it.each([
    ['missing-output', 'echo', 'invalid-result'],
    ['bad-result', 'echo', 'operation-failed'],
    ['deep-result', 'environment', 'MCP'],
  ])('rejects HTTP %s responses through the public call contract', async (mode, name, code) => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, httpConfig(await http(mode)), async (session) => {
      await Effect.runPromise(client.listTools(session));
      await expect(Effect.runPromise(client.callTool(session, { name, arguments: {} }))).rejects.toThrow(code);
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it.each(['json', 'sse'] as const)(
    'cancels an active HTTP %s call and closes its owned network work',
    async (responseMode) => {
      let started = false;
      let cancelled = false;
      const fixture = await fixtureHttp(
        {
          onCall: (name) => {
            if (name === 'slow') started = true;
          },
          cancelled: () => {
            cancelled = true;
          },
        },
        responseMode,
      );
      servers.push(fixture.server);
      const client = new McpClient({ profile: 'local' });
      await connected(client, httpConfig(fixture.url), async (session) => {
        await Effect.runPromise(client.listTools(session));
        const abort = new AbortController();
        const pending = Effect.runPromise(client.callTool(session, { name: 'slow', arguments: { delay: 5000 } }), {
          signal: abort.signal,
        });
        void pending.catch(() => undefined);
        try {
          await expect.poll(() => started).toBe(true);
          abort.abort();
          await expect(pending).rejects.toThrow();
          await expect.poll(() => cancelled).toBe(true);
          await expect.poll(() => client.usage().active).toBe(0);
        } finally {
          abort.abort();
          await pending.catch(() => undefined);
        }
      });
    },
  );
  it('does not follow authentication discovery or invent credentials after a 401', async () => {
    let discoveryCalls = 0;
    const authorization: (string | undefined)[] = [];
    const target = await http('', () => {
      discoveryCalls++;
    });
    const denied = createServer((request, response) => {
      authorization.push(request.headers.authorization);
      response.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${target}"` });
      response.end();
    });
    servers.push(denied);
    await new Promise<void>((resolve) => denied.listen(0, '127.0.0.1', resolve));
    const address = denied.address();
    if (address === null || typeof address === 'string') throw new Error('missing address');
    const client = new McpClient({ profile: 'local' });
    const config = httpConfig(`http://127.0.0.1:${address.port}/mcp`);
    await expect(
      connected(client, { ...config, transport: { ...config.transport, credentials: {} } }, async () => undefined),
    ).rejects.toThrow('MCP');
    expect(authorization.length).toBeGreaterThan(0);
    expect(authorization.every((value) => value === undefined)).toBe(true);
    expect(discoveryCalls).toBe(0);
  });
  it('isolates simultaneous HTTP credentials without global environment swaps', async () => {
    const firstHeaders: (string | undefined)[] = [];
    const secondHeaders: (string | undefined)[] = [];
    const first = await http('', (value) => firstHeaders.push(value));
    const second = await http('', (value) => secondHeaders.push(value));
    const client = new McpClient({ profile: 'docker' });
    await connected(client, httpConfig(first, 'one'), async (one) =>
      connected(client, httpConfig(second, 'two'), async (two) => {
        await Promise.all([Effect.runPromise(client.listTools(one)), Effect.runPromise(client.listTools(two))]);
        await Promise.all([
          Effect.runPromise(client.callTool(one, { name: 'echo', arguments: { value: 'one' } })),
          Effect.runPromise(client.callTool(two, { name: 'echo', arguments: { value: 'two' } })),
        ]);
      }),
    );
    expect(firstHeaders.length).toBeGreaterThan(0);
    expect(secondHeaders.length).toBeGreaterThan(0);
    expect(new Set(firstHeaders)).toEqual(new Set(['Bearer synthetic-one-credential']));
    expect(new Set(secondHeaders)).toEqual(new Set(['Bearer synthetic-two-credential']));
  });
  it('rejects redirects without contacting their destination or forwarding credentials', async () => {
    let targetCalls = 0;
    const target = await http('', () => {
      targetCalls++;
    });
    const redirect = createServer((_request, response) => {
      response.writeHead(307, { Location: target });
      response.end();
    });
    servers.push(redirect);
    await new Promise<void>((resolve) => redirect.listen(0, '127.0.0.1', resolve));
    const address = redirect.address();
    if (address === null || typeof address === 'string') throw new Error('missing address');
    const client = new McpClient({ profile: 'local' });
    await expect(
      connected(client, httpConfig(`http://127.0.0.1:${address.port}/mcp`), async () => undefined),
    ).rejects.toThrow('redirect-denied');
    expect(targetCalls).toBe(0);
  });
  it.each(['', 'sse'])('bounds HTTP %s response bytes and cancels in-flight network work', async (mode) => {
    const client = new McpClient({ profile: 'local', limits: { messageBytes: 4096 } });
    await expect(
      connected(client, httpConfig(await http(mode)), async (session) => {
        await Effect.runPromise(client.listTools(session));
        return Effect.runPromise(client.callTool(session, { name: 'large', arguments: {} }));
      }),
    ).rejects.toThrow('MCP');
    const deadline = new McpClient({ profile: 'local', limits: { callMs: 50 } });
    await expect(
      connected(deadline, httpConfig(await http()), async (session) => {
        await Effect.runPromise(deadline.listTools(session));
        return Effect.runPromise(deadline.callTool(session, { name: 'slow', arguments: { delay: 5000 } }));
      }),
    ).rejects.toThrow('MCP');
    expect(deadline.usage().active).toBe(0);
  });
});
