import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MCP_LIMITS,
  McpFailure,
  ToolAllowance,
  configuration,
  failure,
  keys,
  name,
  record,
  text,
} from './contracts.ts';

afterEach(() => vi.restoreAllMocks());
const stdio = () => ({
  id: 'unit',
  required: true,
  tools: [{ name: 'echo', readOnly: true }],
  transport: {
    kind: 'stdio',
    executable: resolve('/trusted/node'),
    args: ['server.js'],
    cwd: resolve('/trusted'),
    environment: { MODE: 'explicit' },
    credentials: { TOKEN: 'synthetic-secret' },
  },
});
const http = () => ({
  id: 'unit',
  required: false,
  tools: [],
  transport: {
    kind: 'http',
    url: 'http://127.0.0.1:1234/mcp',
    headers: { 'X-Mode': 'explicit' },
    credentials: { Authorization: 'Bearer synthetic' },
  },
});

describe('MCP contract guards, unit', () => {
  it('accepts plain and null-prototype records without accepting arbitrary objects', () => {
    const plain = { value: 1 };
    const bare: unknown = Object.create(null);
    expect(record(plain)).toBe(plain);
    expect(record(bare)).toBe(bare);
    for (const value of [null, [], new Date(), new Map(), 1, 'value']) expect(() => record(value)).toThrow(McpFailure);
  });
  it('requires exactly the expected own fields', () => {
    expect(() => keys({ id: 1 }, ['id'])).not.toThrow();
    expect(() => keys({ id: 1, extra: 2 }, ['id'])).toThrow('invalid-input');
    expect(() => keys({}, ['id'])).toThrow('invalid-input');
  });
  it('accepts long text and rejects NUL without trimming data', () => {
    expect(text(' π\r\n ')).toBe(' π\r\n ');
    expect(text('x'.repeat(65_536))).toHaveLength(65_536);
    expect(text('x'.repeat(65_537))).toHaveLength(65_537);
    for (const value of ['a\0b', undefined, 3]) expect(() => text(value)).toThrow('invalid-input');
  });
  it.each(['vendor.echo', 'a-b_c.2', '__proto__', 'x'.repeat(128)])(
    'preserves a valid tool identifier: %s',
    (value) => {
      expect(name(value)).toBe(value);
    },
  );
  it.each(['', 'has space', 'x'.repeat(129), 'λ', '../escape'])('rejects an invalid tool identifier: %s', (value) => {
    expect(() => name(value)).toThrow('invalid-name');
  });
  it('preserves typed failures but discards foreign error content and causes', () => {
    const typed = new McpFailure('busy');
    expect(failure(typed)).toBe(typed);
    for (const value of [new Error('synthetic-secret'), { message: 'synthetic-secret' }, 'synthetic-secret']) {
      const result = failure(value);
      expect(result.message).toBe('MCP operation-failed');
      expect(result.cause).toBeUndefined();
    }
  });
});

describe('MCP trusted configuration, unit', () => {
  it('copies selected stdio values without consulting the environment', () => {
    const input = stdio();
    const parsed = configuration(input, 'local');
    input.transport.environment.MODE = 'changed';
    input.transport.credentials.TOKEN = 'changed';
    expect(parsed.transport).toEqual({
      kind: 'stdio',
      executable: resolve('/trusted/node'),
      args: ['server.js'],
      cwd: resolve('/trusted'),
      environment: { MODE: 'explicit' },
      credentials: { TOKEN: 'synthetic-secret' },
    });
  });
  it('accepts explicit loopback HTTP destinations and selected credentials', () => {
    expect(configuration(http(), 'docker').transport).toEqual(http().transport);
  });
  it.each([
    'http://example.invalid/mcp',
    'http://192.168.1.2/mcp',
    'http://10.0.0.2/mcp',
    'http://[fd00::1]/mcp',
    'http://localhost.example.invalid/mcp',
    'http://127.0.0.1.example.invalid/mcp',
    'http://0.0.0.0/mcp',
  ])('rejects credentialed non-loopback HTTP before I/O: %s', (url) => {
    const input = http();
    expect(() => configuration({ ...input, transport: { ...input.transport, url } }, 'local')).toThrow(
      'invalid-destination',
    );
  });
  it.each([
    'http://localhost/mcp',
    'http://127.0.0.1/mcp',
    'http://127.12.3.4/mcp',
    'http://127.1/mcp',
    'http://[::1]/mcp',
    'https://example.invalid/mcp',
    'https://192.168.1.2/mcp',
  ])('preserves credentialed HTTPS or loopback HTTP: %s', (url) => {
    const input = http();
    expect(configuration({ ...input, transport: { ...input.transport, url } }, 'local').transport).toMatchObject({
      url: new URL(url).href,
      credentials: input.transport.credentials,
    });
  });
  it('preserves explicitly selected unauthenticated non-loopback HTTP', () => {
    const input = http();
    expect(
      configuration(
        { ...input, transport: { ...input.transport, url: 'http://example.invalid/mcp', credentials: {} } },
        'local',
      ).transport,
    ).toMatchObject({
      url: 'http://example.invalid/mcp',
      credentials: {},
    });
  });

  it.each(['local', 'docker'] as const)('permits trusted write-capable selections only outside CI: %s', (profile) => {
    const input = stdio();
    input.tools = [{ name: 'write', readOnly: false }];
    expect(configuration(input, profile).tools).toEqual([{ name: 'write', readOnly: false }]);
    expect(() => configuration(input, 'untrusted-ci')).toThrow('profile-denied');
  });
  it('rejects permission and environment ambiguity', () => {
    const input = stdio();
    expect(() =>
      configuration(
        {
          ...input,
          tools: [
            { name: 'echo', readOnly: true },
            { name: 'echo', readOnly: true },
          ],
        },
        'local',
      ),
    ).toThrow('invalid-permission');
    expect(() =>
      configuration({ ...input, transport: { ...input.transport, environment: { TOKEN: 'public' } } }, 'local'),
    ).toThrow('credential-collision');
    expect(() =>
      configuration({ ...input, transport: { ...input.transport, environment: { 'bad=name': 'value' } } }, 'local'),
    ).toThrow('invalid-environment');
  });
  it.each([
    { url: 'https://user:synthetic@example.invalid/mcp' },
    { url: 'file:///private/mcp' },
    { url: 'http://localhost/mcp#fragment' },
    { headers: { Host: 'other.invalid' } },
    { headers: { Authorization: 'synthetic' } },
    { headers: { 'Mcp-Session-Id': 'forged' } },
    { credentials: { Authorization: 'Bearer x\r\nX-Injected: x' } },
    { headers: { 'x-key': 'public' }, credentials: { 'X-Key': 'private' } },
  ])('rejects unsafe HTTP settings without I/O: %j', (override) => {
    const input = http();
    expect(() => configuration({ ...input, transport: { ...input.transport, ...override } }, 'local')).toThrow(
      McpFailure,
    );
  });
  it('rejects unknown settings and nonabsolute process paths', () => {
    const input = stdio();
    expect(() => configuration({ ...input, installer: true }, 'local')).toThrow('invalid-input');
    expect(() => configuration({ ...input, transport: { ...input.transport, executable: 'node' } }, 'local')).toThrow(
      'invalid-input',
    );
    expect(() => configuration({ ...input, transport: { ...input.transport, cwd: '.' } }, 'local')).toThrow(
      'invalid-input',
    );
  });
});

describe('shared tool allowance, unit', () => {
  it('enforces concurrency without charging rejected busy calls or resetting attempts', () => {
    const allowance = new ToolAllowance({ concurrency: 1, attempts: 2 });
    const release = allowance.begin();
    expect(() => allowance.begin()).toThrow('busy');
    expect(allowance.snapshot()).toEqual({ attempts: 1, active: 1, bytes: 0 });
    release();
    allowance.attempt();
    expect(() => allowance.begin()).toThrow('attempt-limit');
    expect(allowance.snapshot()).toEqual({ attempts: 2, active: 0, bytes: 0 });
  });
  it('accounts for bytes on both successful and rejected operations', () => {
    const allowance = new ToolAllowance({ transportBytes: 10 });
    allowance.chargeBytes(8);
    expect(() => allowance.chargeBytes(3)).toThrow('byte-limit');
    expect(allowance.snapshot().bytes).toBe(11);
  });
  it('bounds catalog bytes and tool counts independently', () => {
    const count = new ToolAllowance({ tools: 1 });
    count.chargeCatalog(1);
    expect(() => count.chargeCatalog(1)).toThrow('catalog-limit');
    const bytes = new ToolAllowance({ catalogBytes: 10 });
    expect(() => bytes.chargeCatalog(11)).toThrow('catalog-limit');
  });
  it('uses an absolute monotonic deadline rather than resetting it between calls', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    const allowance = new ToolAllowance({ lifetimeMs: 1000 });
    clock.mockReturnValue(1099);
    expect(() => allowance.check()).not.toThrow();
    clock.mockReturnValue(1100);
    expect(() => allowance.begin()).toThrow('deadline');
  });
  it.each([
    { attempts: 0 },
    { callMs: NaN },
    { pages: 1.5 },
    { concurrency: Infinity },
    { tools: MCP_LIMITS.tools + 1 },
    { extra: 1 },
  ])('rejects invalid or raised limits: %j', (limits) => {
    expect(() => Reflect.construct(ToolAllowance, [limits])).toThrow('invalid-limits');
  });
  it('redacts literal and JSON-escaped spellings recursively without rewriting replacements', () => {
    const allowance = new ToolAllowance();
    allowance.register({ first: 'a.*b', second: 'R', third: 'quoted"value', empty: '' });
    expect(allowance.redact({ 'a.*b': ['a.*b', 'aZZb', 'quoted\\"value'] })).toEqual({
      '[REDACTED]': ['[REDACTED]', 'aZZb', '[REDACTED]'],
    });
    allowance.register({ later: 'new-secret' });
    expect(allowance.redact('new-secret')).toBe('[REDACTED]');
  });
  it('rejects colliding redacted keys instead of silently dropping fields', () => {
    const allowance = new ToolAllowance();
    allowance.register({ first: 'fixture-a', second: 'fixture-b' });
    expect(() => allowance.redact({ 'fixture-a-count': 1, 'fixture-b-count': 2 })).toThrow('redaction-collision');
    expect(allowance.redact({ 'fixture-a-count': 1, visible: 2 })).toEqual({ '[REDACTED]-count': 1, visible: 2 });
  });
  it('rejects redaction expansion beyond the output bound', () => {
    const allowance = new ToolAllowance({ messageBytes: 20 });
    allowance.register({ token: 'x' });
    expect(() => allowance.redact('xxx')).toThrow('byte-limit');
  });
});
