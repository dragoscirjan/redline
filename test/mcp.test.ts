import { Effect } from 'effect';
import { createServer, type Server as HttpServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpClient, type McpServerConfiguration, type McpSession } from '../src/mcp/client.ts';
import { MCP_LIMITS, ToolAllowance, configuration } from '../src/mcp/contracts.ts';
import { compileSchema, jsonBytes } from '../src/mcp/schema.ts';
import { fixtureServer } from './fixtures/mcp-server.ts';

const roots: string[] = [];
const servers: HttpServer[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve()); server.closeAllConnections();
  })));
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'redline-mcp-')); roots.push(root); return root;
}
const selected = ['echo', 'slow', 'failure', 'rpc_error', 'invalid', 'environment', 'spawn', 'large'];
function stdio(environment: Record<string, string> = {}, id = 'fixture', executable = process.execPath): McpServerConfiguration {
  return { id, required: true, tools: selected.map(name => ({ name, readOnly: true })),
    transport: { kind: 'stdio', executable, args: [resolve('test/fixtures/mcp-stdio.mjs')],
      cwd: resolve('.'), environment, credentials: { TEST_SECRET: `synthetic-${id}-credential` } } };
}
async function connected<T>(client: McpClient, config: McpServerConfiguration, run: (session: McpSession) => Promise<T>): Promise<T> {
  return Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const session = yield* client.connect(config);
    return yield* Effect.tryPromise({ try: () => run(session), catch: error => error });
  })));
}
async function http(mode = '', onHeaders?: (value: string | undefined) => void): Promise<string> {
  const server = createServer(async (request, response) => {
    onHeaders?.(request.headers.authorization);
    const sdk = fixtureServer({ mode });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: mode !== 'sse' });
    response.once('close', () => { void sdk.close(); });
    try { await sdk.connect(transport); await transport.handleRequest(request, response); }
    catch { if (!response.headersSent) response.writeHead(500); response.end(); }
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('missing loopback address');
  return `http://127.0.0.1:${address.port}/mcp`;
}
function httpConfig(url: string, id = 'http'): McpServerConfiguration {
  return { id, required: true, tools: selected.map(name => ({ name, readOnly: true })),
    transport: { kind: 'http', url, headers: {}, credentials: { Authorization: `Bearer synthetic-${id}-credential` } } };
}
async function running(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux') return !(await readFile(`/proc/${pid}/stat`, 'utf8')).includes(') Z ');
    return true;
  } catch { return false; }
}
async function pidFile(path: string): Promise<number> {
  await expect.poll(async () => readFile(path, 'utf8').catch(() => ''), { timeout: 3000 }).not.toBe('');
  return Number(await readFile(path, 'utf8'));
}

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
    expect(() => configuration({ ...base, tools: [{ name: 'echo', readOnly: true }, { name: 'echo', readOnly: true }] }, 'local')).toThrow('invalid-permission');
    expect(() => configuration({ ...base, tools: [{ name: 'echo', readOnly: false }] }, 'untrusted-ci')).toThrow('profile-denied');
    expect(() => configuration({ ...base, tools: [{ name: 'echo', readOnly: false }] }, 'local')).not.toThrow();
    const config = httpConfig('http://127.0.0.1:1/mcp');
    expect(() => configuration({ ...config, transport: { kind: 'http', url: 'https://user:secret@example.invalid', headers: {}, credentials: {} } }, 'local')).toThrow('invalid-destination');
    expect(() => configuration({ ...config, transport: { kind: 'http', url: 'file:///tmp/server', headers: {}, credentials: {} } }, 'local')).toThrow('invalid-destination');
    expect(() => configuration({ ...config, transport: { kind: 'http', url: 'http://localhost', headers: { Authorization: 'not-allowed-here' }, credentials: {} } }, 'local')).toThrow('credential-placement');
  });
  it('redacts literal credentials once without rewriting its replacement marker', () => {
    const allowance = new ToolAllowance();
    allowance.register({ first: 'x', second: 'R', third: 'a.*b' });
    expect(allowance.redact('x and a.*b')).toBe('[REDACTED] and [REDACTED]');
    expect(allowance.redact('aZZb')).toBe('aZZb');
    expect(() => allowance.redact('x'.repeat(MCP_LIMITS.messageBytes / 2))).toThrow('byte-limit');
  });
  it('rejects unsafe limits, non-JSON values, nesting and executable schema features', () => {
    expect(() => new ToolAllowance({ attempts: 101 })).toThrow('invalid-limits');
    expect(() => new ToolAllowance({ callMs: NaN })).toThrow('invalid-limits');
    const cyclic: { next?: unknown } = {}; cyclic.next = cyclic;
    expect(() => jsonBytes(cyclic, 1000)).toThrow('invalid-json');
    expect(() => jsonBytes({ value: () => undefined }, 1000)).toThrow('invalid-json');
    expect(() => compileSchema({ type: 'object', patternProperties: {} }, 1000)).toThrow('unsupported-schema');
    expect(() => compileSchema({ type: 'object', $ref: 'https://invalid.test/schema' }, 1000)).toThrow('unsupported-schema');
    expect(() => compileSchema({ type: 'object', required: 'invalid' }, 1000)).toThrow('invalid-schema');
    expect(() => new ToolAllowance({ messageBytes: MCP_LIMITS.messageBytes + 1 })).toThrow('invalid-limits');
  });
});

describe('real stdio MCP children', () => {
  it.each(['node', 'bun'])('discovers both pages and validates calls with a real %s child', async runtime => {
    const executable = runtime === 'node' ? process.execPath : execFileSync('which', ['bun'], { encoding: 'utf8' }).trim();
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({}, 'fixture', executable), async session => {
      const catalog = await Effect.runPromise(client.listTools(session));
      expect(catalog.map(tool => tool.name)).toEqual(selected);
      const result = await Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'exact\nsource\r\n' } }));
      expect(result).toMatchObject({ status: 'success', structuredContent: { value: 'exact\nsource\r\n' }, redacted: false });
      expect(client.observations().map(event => [event.stage, event.status])).toEqual([
        ['connect', 'attempted'], ['connect', 'success'], ['discover', 'attempted'], ['discover', 'success'], ['call', 'attempted'], ['call', 'success'],
      ]);
      expect(client.usage().active).toBe(0);
      expect(client.securityWarnings()).toEqual([expect.stringContaining('not sandboxed')]);
    });
    expect(client.usage().active).toBe(0);
  });
  it('uses only the selected environment and redacts selected credentials from results', async () => {
    vi.stubEnv('AMBIENT_SENTINEL', 'must-not-be-inherited');
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_SELECTED: 'explicit' }), async session => {
      await Effect.runPromise(client.listTools(session));
      const result = await Effect.runPromise(client.callTool(session, { name: 'environment', arguments: {} }));
      const serialized = JSON.stringify(result);
      expect(serialized).toContain('[REDACTED]'); expect(serialized).toContain('explicit');
      expect(serialized).not.toContain('must-not-be-inherited'); expect(serialized).not.toContain('synthetic-fixture-credential');
      expect(serialized).not.toContain('HOME'); expect(result.redacted).toBe(true);
    });
  });
  it.each([
    ['collision', 'tool-collision'], ['bad-schema', 'unsupported-schema'], ['invalid-schema', 'invalid-schema'],
    ['huge-schema', 'byte-limit'], ['cycle', 'discovery-cycle'], ['pages', 'page-limit'],
  ])('rejects %s discovery without a usable partial catalog', async (mode, error) => {
    const client = new McpClient({ profile: 'local', limits: { pages: 3 } });
    await expect(connected(client, stdio({ TEST_MODE: mode }), session => Effect.runPromise(client.listTools(session)))).rejects.toThrow(error);
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
  });
  it.each(['invalid-arguments', 'invalid-result', 'tool-denied'])('enforces %s', async expected => {
    const client = new McpClient({ profile: 'local' });
    const config = stdio();
    await expect(connected(client, { ...config, tools: config.tools.filter(tool => tool.name !== 'spawn') }, async session => {
      await Effect.runPromise(client.listTools(session));
      return Effect.runPromise(client.callTool(session, expected === 'invalid-arguments'
        ? { name: 'echo', arguments: { unexpected: true } }
        : { name: expected === 'invalid-result' ? 'invalid' : 'spawn', arguments: {} }));
    })).rejects.toThrow(expected);
  });
  it('distinguishes tool errors from transport errors and never exposes raw SDK errors', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio(), async session => {
      await Effect.runPromise(client.listTools(session));
      expect(await Effect.runPromise(client.callTool(session, { name: 'failure', arguments: { value: 'synthetic-fixture-credential' } })))
        .toMatchObject({ status: 'tool-error', redacted: true });
      await expect(Effect.runPromise(client.callTool(session, { name: 'rpc_error', arguments: { value: 'synthetic-fixture-credential' } })))
        .rejects.toThrow('MCP operation-failed');
    });
    expect(client.readiness().requiredCapabilityFailure).toBe(true);
    expect(JSON.stringify(client.observations())).not.toContain('credential');
  });
  it('redacts discovery metadata and rejects missing selected tools', async () => {
    const client = new McpClient({ profile: 'local' });
    await connected(client, { ...stdio({ TEST_MODE: 'redact-catalog' }), tools: [{ name: 'echo', readOnly: true }] }, async session => {
      const catalog = await Effect.runPromise(client.listTools(session));
      expect(catalog[0]?.description).toBe('[REDACTED]');
    });
    const missing = new McpClient({ profile: 'local' });
    await expect(connected(missing, { ...stdio(), tools: [{ name: 'not-present', readOnly: true }] },
      session => Effect.runPromise(missing.listTools(session)))).rejects.toThrow('missing-tool');
  });
  it('reports an unexpected idle disconnect as required-capability failure', async () => {
    const root = await directory(); const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_PID_FILE: file }), async session => {
      await Effect.runPromise(client.listTools(session));
      process.kill(await pidFile(file), 'SIGTERM');
      await expect.poll(() => client.readiness().requiredCapabilityFailure, { timeout: 2000 }).toBe(true);
    });
  });
  it('records optional failures as warnings and required failures as incomplete readiness', async () => {
    const client = new McpClient({ profile: 'local' });
    await expect(connected(client, { ...stdio(), required: false, transport: {
      kind: 'stdio', executable: '/nonexistent/redline-mcp-fixture', args: [], cwd: resolve('.'), environment: {}, credentials: {},
    } }, async () => undefined)).rejects.toThrow('MCP');
    expect(client.readiness()).toEqual({ warnings: ['fixture'], requiredCapabilityFailure: false });
  });
  it('cleans the owned process group, including a real grandchild, on scope exit', async () => {
    const root = await directory(); const parentFile = join(root, 'parent'); const grandFile = join(root, 'grand');
    const client = new McpClient({ profile: 'local' });
    const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: {}, stdio: 'ignore' });
    const unrelatedExit = new Promise<void>(resolve => unrelated.once('exit', () => resolve()));
    await new Promise<void>(resolve => unrelated.once('spawn', resolve));
    try {
      await connected(client, stdio({ TEST_PID_FILE: parentFile, TEST_GRANDPID_FILE: grandFile }), async session => {
        await Effect.runPromise(client.listTools(session));
        await Effect.runPromise(client.callTool(session, { name: 'spawn', arguments: {} }));
        expect(await running(await pidFile(parentFile))).toBe(true);
      });
      const parent = await pidFile(parentFile); const grand = await pidFile(grandFile);
      await expect.poll(() => running(parent), { timeout: 2000 }).toBe(false);
      await expect.poll(() => running(grand), { timeout: 2000 }).toBe(false);
      expect(unrelated.pid === undefined ? false : await running(unrelated.pid)).toBe(true);
    } finally { unrelated.kill('SIGKILL'); await unrelatedExit; }
  });
  it('escalates cleanup when a real child ignores TERM', async () => {
    const root = await directory(); const file = join(root, 'pid'); const termFile = join(root, 'term');
    const client = new McpClient({ profile: 'local' });
    await connected(client, stdio({ TEST_MODE: 'ignore-term', TEST_PID_FILE: file, TEST_TERM_FILE: termFile }), async session => {
      await Effect.runPromise(client.listTools(session));
    });
    expect(await readFile(termFile, 'utf8')).toBe('ignored');
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
  });
  it('cancels a real in-flight call and closes its child', async () => {
    const root = await directory(); const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local' });
    await expect(connected(client, stdio({ TEST_PID_FILE: file }), async session => {
      await Effect.runPromise(client.listTools(session));
      const abort = new AbortController();
      const call = Effect.runPromise(client.callTool(session, { name: 'slow', arguments: { delay: 5000 } }), { signal: abort.signal });
      await expect.poll(() => client.observations().some(event => event.stage === 'call' && event.status === 'attempted')).toBe(true);
      abort.abort();
      return call;
    })).rejects.toThrow();
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
    expect(client.usage().active).toBe(0);
  });
  it.each(['hang-connect', 'overflow', 'stderr-overflow'])('bounds %s and reaps its real child', async mode => {
    const root = await directory(); const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local', limits: { connectMs: 800, transportBytes: 100_000 } });
    await expect(connected(client, stdio({ TEST_MODE: mode, TEST_PID_FILE: file }), async () => undefined)).rejects.toThrow('MCP');
    const pid = await pidFile(file);
    await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
  });
  it('bounds discovery time, catalog size, tool count, arguments and results', async () => {
    for (const limits of [{ catalogBytes: 100 }, { tools: 1 }, { argumentBytes: 10 }, { messageBytes: 4096 }]) {
      const client = new McpClient({ profile: 'local', limits });
      await expect(connected(client, stdio(), async session => {
        await Effect.runPromise(client.listTools(session));
        return Effect.runPromise(client.callTool(session, { name: 'large', arguments: { value: 'value exceeds ten bytes' } }));
      })).rejects.toThrow('MCP');
    }
    const client = new McpClient({ profile: 'local', limits: { callMs: 50 } });
    await expect(connected(client, stdio({ TEST_MODE: 'hang-discovery' }), session => Effect.runPromise(client.listTools(session))))
      .rejects.toThrow('MCP');
  });
  it('rejects concurrent work immediately across MCP and captured-source operations', async () => {
    const client = new McpClient({ profile: 'local', limits: { concurrency: 1 } });
    await connected(client, stdio(), async session => {
      await Effect.runPromise(client.listTools(session));
      const abort = new AbortController();
      const slow = Effect.runPromise(client.callTool(session, { name: 'slow', arguments: { delay: 5000 } }), { signal: abort.signal });
      const completion = slow.catch(() => undefined);
      try {
        await expect.poll(() => client.usage().active).toBe(1);
        await expect(Effect.runPromise(client.callTool(session, { name: 'echo', arguments: {} }))).rejects.toThrow('busy');
        await expect(Effect.runPromise(client.callCapturedTool({ sourceDirectory: '/unused', reviewDirectory: '/unused', dispose: async () => undefined },
          { name: 'list_files', arguments: { prefix: '', limit: 1 } }))).rejects.toThrow('busy');
      } finally { abort.abort(); await completion; }
    });
    expect(client.usage().active).toBe(0);
  });
  it('closes idle children at the shared lifetime deadline and reports incomplete readiness', async () => {
    const root = await directory(); const file = join(root, 'pid');
    const client = new McpClient({ profile: 'local', limits: { lifetimeMs: 1000 } });
    await connected(client, stdio({ TEST_PID_FILE: file }), async session => {
      await Effect.runPromise(client.listTools(session));
      const pid = await pidFile(file);
      await expect.poll(() => running(pid), { timeout: 2000 }).toBe(false);
      expect(client.readiness().requiredCapabilityFailure).toBe(true);
      await expect(Effect.runPromise(client.listTools(session))).rejects.toThrow('invalid-session');
    });
  });
  it('shares attempt and connection caps across sessions without name collisions', async () => {
    const client = new McpClient({ profile: 'local', limits: { connections: 2, attempts: 6 } });
    await connected(client, stdio({}, 'one'), async first => {
      await connected(client, stdio({}, 'two'), async second => {
        await Effect.runPromise(client.listTools(first)); await Effect.runPromise(client.listTools(second));
        await expect(Effect.runPromise(client.callTool(first, { name: 'echo', arguments: {} }))).rejects.toThrow('attempt-limit');
        await expect(connected(client, stdio({}, 'one'), async () => undefined)).rejects.toThrow('connection-collision');
        await expect(connected(client, stdio({}, 'three'), async () => undefined)).rejects.toThrow('connection-limit');
      });
    });
    expect(client.usage().attempts).toBe(6);
  });
});

describe('loopback Streamable HTTP MCP', () => {
  it.each(['', 'sse'])('uses the real SDK over bounded HTTP %s responses', async mode => {
    const client = new McpClient({ profile: 'untrusted-ci' });
    await connected(client, httpConfig(await http(mode)), async session => {
      expect(await Effect.runPromise(client.listTools(session))).toHaveLength(8);
      expect(await Effect.runPromise(client.callTool(session, { name: 'echo', arguments: { value: 'loopback' } })))
        .toMatchObject({ status: 'success', structuredContent: { value: 'loopback' } });
    });
  });
  it('isolates simultaneous HTTP credentials without global environment swaps', async () => {
    const firstHeaders: (string | undefined)[] = []; const secondHeaders: (string | undefined)[] = [];
    const first = await http('', value => firstHeaders.push(value)); const second = await http('', value => secondHeaders.push(value));
    const client = new McpClient({ profile: 'docker' });
    await connected(client, httpConfig(first, 'one'), async one => connected(client, httpConfig(second, 'two'), async two => {
      await Promise.all([Effect.runPromise(client.listTools(one)), Effect.runPromise(client.listTools(two))]);
      await Promise.all([Effect.runPromise(client.callTool(one, { name: 'echo', arguments: { value: 'one' } })),
        Effect.runPromise(client.callTool(two, { name: 'echo', arguments: { value: 'two' } }))]);
    }));
    expect(firstHeaders.length).toBeGreaterThan(0); expect(secondHeaders.length).toBeGreaterThan(0);
    expect(new Set(firstHeaders)).toEqual(new Set(['Bearer synthetic-one-credential']));
    expect(new Set(secondHeaders)).toEqual(new Set(['Bearer synthetic-two-credential']));
  });
  it('rejects redirects without contacting their destination or forwarding credentials', async () => {
    let targetCalls = 0;
    const target = await http('', () => { targetCalls++; });
    const redirect = createServer((_request, response) => { response.writeHead(307, { Location: target }); response.end(); });
    servers.push(redirect);
    await new Promise<void>(resolve => redirect.listen(0, '127.0.0.1', resolve));
    const address = redirect.address(); if (address === null || typeof address === 'string') throw new Error('missing address');
    const client = new McpClient({ profile: 'local' });
    await expect(connected(client, httpConfig(`http://127.0.0.1:${address.port}/mcp`), async () => undefined)).rejects.toThrow('redirect-denied');
    expect(targetCalls).toBe(0);
  });
  it.each(['', 'sse'])('bounds HTTP %s response bytes and cancels in-flight network work', async mode => {
    const client = new McpClient({ profile: 'local', limits: { messageBytes: 4096 } });
    await expect(connected(client, httpConfig(await http(mode)), async session => {
      await Effect.runPromise(client.listTools(session));
      return Effect.runPromise(client.callTool(session, { name: 'large', arguments: {} }));
    })).rejects.toThrow('MCP');
    const deadline = new McpClient({ profile: 'local', limits: { callMs: 50 } });
    await expect(connected(deadline, httpConfig(await http()), async session => {
      await Effect.runPromise(deadline.listTools(session));
      return Effect.runPromise(deadline.callTool(session, { name: 'slow', arguments: { delay: 5000 } }));
    })).rejects.toThrow('MCP');
    expect(deadline.usage().active).toBe(0);
  });
});
