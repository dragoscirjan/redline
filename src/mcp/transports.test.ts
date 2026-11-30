import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolAllowance } from './contracts.ts';
import { OwnedStdioTransport, boundedFetch } from './transports.ts';

const processBoundary = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: processBoundary.spawn }));
class MemoryChild extends EventEmitter {
  pid: number | undefined = 54321;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
}
const platform = Object.getOwnPropertyDescriptor(process, 'platform');
let child: MemoryChild;
const transports: OwnedStdioTransport[] = [];
const fetchBoundary = vi.fn<typeof fetch>();
const stdioConfig = {
  kind: 'stdio' as const,
  executable: '/trusted/node',
  args: ['server.js'],
  cwd: '/trusted',
  environment: { MODE: 'selected' },
  credentials: { TOKEN: 'synthetic-secret' },
};
function owned(allowance = new ToolAllowance()) {
  const transport = new OwnedStdioTransport(stdioConfig, allowance);
  transports.push(transport);
  return transport;
}
beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  child = new MemoryChild();
  processBoundary.spawn.mockReset().mockImplementation(() => {
    queueMicrotask(() => child.emit('spawn'));
    return child;
  });
  vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (signal === 'SIGTERM') child.emit('close');
    return true;
  });
  fetchBoundary.mockReset().mockRejectedValue(new Error('No HTTP response configured'));
  vi.stubGlobal('fetch', fetchBoundary);
});
afterEach(async () => {
  child.emit('close');
  await Promise.allSettled(transports.splice(0).map((transport) => transport.close()));
  child.stdin.destroy();
  child.stdout.destroy();
  child.stderr.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (platform !== undefined) Object.defineProperty(process, 'platform', platform);
});

describe('owned stdio transport, unit at process/pipe boundaries', () => {
  it('spawns only explicit arguments and environment, never a shell', async () => {
    const transport = owned();
    await transport.start();
    expect(processBoundary.spawn).toHaveBeenCalledWith('/trusted/node', ['server.js'], {
      cwd: '/trusted',
      env: { MODE: 'selected', TOKEN: 'synthetic-secret' },
      shell: false,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await expect(transport.start()).rejects.toThrow('already-started');
  });
  it('frames outbound messages and parses split incoming frames without spawning a real process', async () => {
    const transport = owned();
    const received = vi.fn();
    transport.onmessage = received;
    await transport.start();
    await transport.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const bytes: unknown = child.stdin.read();
    if (!Buffer.isBuffer(bytes)) throw new Error('missing serialized frame');
    expect(JSON.parse(bytes.toString('utf8'))).toEqual({ jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(bytes.at(-1)).toBe(10);
    child.stdout.write('{"jsonrpc":"2.0","id":1,');
    expect(received).not.toHaveBeenCalled();
    child.stdout.write('"result":{"value":"ok"}}\n');
    expect(received).toHaveBeenCalledWith({ jsonrpc: '2.0', id: 1, result: { value: 'ok' } });
  });
  it('accepts multiple bounded frames coalesced into one stdout chunk', async () => {
    const transport = owned(new ToolAllowance({ messageBytes: 128 }));
    const received = vi.fn();
    const error = vi.fn();
    transport.onmessage = received;
    transport.onerror = error;
    await transport.start();
    const first = { jsonrpc: '2.0', id: 1, result: { value: 'x'.repeat(60) } };
    const second = { jsonrpc: '2.0', id: 2, result: { value: 'y'.repeat(60) } };
    child.stdout.write(JSON.stringify(first) + '\n' + JSON.stringify(second) + '\n');
    expect(error).not.toHaveBeenCalled();
    expect(received.mock.calls.map(([message]) => message)).toEqual([first, second]);
  });
  it('refuses messages before start or after close', async () => {
    const transport = owned();
    await expect(transport.send({ jsonrpc: '2.0', method: 'ping' })).rejects.toThrow('session-closed');
    await transport.start();
    await transport.close();
    await expect(transport.send({ jsonrpc: '2.0', method: 'ping' })).rejects.toThrow('session-closed');
  });
  it('treats close-before-start as terminal instead of acquiring an unowned child later', async () => {
    const transport = owned();
    await transport.close();
    await expect(transport.start()).rejects.toThrow('session-closed');
    expect(processBoundary.spawn).not.toHaveBeenCalled();
  });
  it('reports launch errors without forwarding raw process errors', async () => {
    child.pid = undefined;
    processBoundary.spawn.mockImplementationOnce(() => {
      queueMicrotask(() => {
        child.emit('error', new Error('synthetic-secret'));
        child.emit('close');
      });
      return child;
    });
    const transport = owned();
    const error = vi.fn();
    transport.onerror = error;
    await expect(transport.start()).rejects.toThrow('launch-failed');
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'MCP launch-failed' }));
  });
  it('rejects oversized outbound frames before writing to a pipe', async () => {
    const transport = owned(new ToolAllowance({ messageBytes: 20 }));
    await transport.start();
    await expect(transport.send({ jsonrpc: '2.0', method: 'ping' })).rejects.toThrow('byte-limit');
    expect(child.stdin.read()).toBeNull();
  });
  it.each(['not-json\n', 'x'.repeat(100)])('closes on invalid or oversized incoming data: %s', async (input) => {
    const transport = owned(new ToolAllowance({ messageBytes: 64 }));
    const error = vi.fn();
    const received = vi.fn();
    transport.onerror = error;
    transport.onmessage = received;
    await transport.start();
    child.stdout.write(input);
    expect(process.kill).toHaveBeenCalledWith(-54321, 'SIGTERM');
    await transport.close();
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'MCP transport-failed' }));
    expect(received).not.toHaveBeenCalled();
  });
  it('counts discarded stderr against the aggregate allowance without exposing diagnostics', async () => {
    const allowance = new ToolAllowance({ transportBytes: 3 });
    const transport = owned(allowance);
    const error = vi.fn();
    transport.onerror = error;
    await transport.start();
    child.stderr.write('noise');
    await transport.close();
    expect(allowance.snapshot().bytes).toBe(5);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'MCP transport-failed' }));
  });
  it('converts pipe write failures to a bounded transport error', async () => {
    const transport = owned();
    await transport.start();
    vi.spyOn(child.stdin, 'write').mockImplementation((_chunk: unknown, callback: unknown) => {
      if (typeof callback === 'function') callback(new Error('synthetic-secret'));
      return false;
    });
    await expect(transport.send({ jsonrpc: '2.0', method: 'ping' })).rejects.toThrow('MCP transport-failed');
  });
  it('terminates only the owned group and makes repeated close calls idempotent', async () => {
    const transport = owned();
    await transport.start();
    const first = transport.close();
    expect(transport.close()).toBe(first);
    await first;
    expect(process.kill).toHaveBeenNthCalledWith(1, -54321, 'SIGTERM');
    expect(process.kill).toHaveBeenNthCalledWith(2, -54321, 'SIGKILL');
    expect(process.kill).toHaveBeenCalledTimes(2);
  });
  it('escalates to KILL after the bounded TERM interval', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(process.kill).mockImplementation((_pid, signal) => {
      if (signal === 'SIGKILL') child.emit('close');
      return true;
    });
    const transport = owned();
    await transport.start();
    const closing = transport.close();
    await vi.advanceTimersByTimeAsync(299);
    expect(process.kill).toHaveBeenCalledExactlyOnceWith(-54321, 'SIGTERM');
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(process.kill).toHaveBeenLastCalledWith(-54321, 'SIGKILL');
  });
  it('fails cleanup if the owned child does not close within the bounded interval', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(process.kill).mockReturnValue(true);
    const transport = owned();
    await transport.start();
    await Promise.all([expect(transport.close()).rejects.toThrow('cleanup-failed'), vi.advanceTimersByTimeAsync(1000)]);
    expect(child.stdin.destroyed).toBe(true);
  });
  it('accepts an already-gone owned group', async () => {
    const transport = owned();
    await transport.start();
    child.emit('close');
    vi.mocked(process.kill).mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    });
    await expect(transport.close()).resolves.toBeUndefined();
  });
  it.each(['SIGTERM', 'SIGKILL'] as const)(
    'releases local pipes when %s is denied without hiding cleanup failure',
    async (denied) => {
      const transport = owned();
      await transport.start();
      vi.mocked(process.kill).mockImplementation((_pid, signal) => {
        if (signal === denied) throw Object.assign(new Error('synthetic-secret'), { code: 'EPERM' });
        if (signal === 'SIGTERM') child.emit('close');
        return true;
      });
      await expect(transport.close()).rejects.toThrow('MCP cleanup-failed');
      expect([child.stdin.destroyed, child.stdout.destroyed, child.stderr.destroyed]).toEqual([true, true, true]);
    },
  );
  it('fails explicitly on an unsupported Windows stdio profile without spawning', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    await expect(owned().start()).rejects.toThrow('unsupported-stdio-platform');
    expect(processBoundary.spawn).not.toHaveBeenCalled();
  });
});

const endpoint = 'https://unit.invalid/mcp';
function http(allowance = new ToolAllowance(), signal = new AbortController().signal) {
  return boundedFetch(endpoint, { Authorization: 'Bearer selected' }, allowance, signal);
}
describe('bounded fetch, unit at the native fetch/stream boundary', () => {
  it('injects only selected credentials and preserves SDK headers while rejecting redirects and cookies', async () => {
    fetchBoundary.mockResolvedValue(new Response('yes'));
    const allowance = new ToolAllowance();
    const response = await http(allowance)(endpoint, {
      method: 'POST',
      body: '{"a":1}',
      headers: { Authorization: 'ambient', 'X-SDK': 'present' },
    });
    expect(await response.text()).toBe('yes');
    expect(allowance.snapshot().bytes).toBe(10);
    const init = fetchBoundary.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('manual');
    expect(init?.credentials).toBe('omit');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer selected');
    expect(headers.get('x-sdk')).toBe('present');
  });
  it('denies endpoint changes before forwarding credentials', async () => {
    await expect(http()('https://other.invalid/mcp')).rejects.toThrow('destination-denied');
    expect(fetchBoundary).not.toHaveBeenCalled();
  });
  it('rejects oversized and non-string request bodies before fetch', async () => {
    await expect(http(new ToolAllowance({ messageBytes: 3 }))(endpoint, { body: 'four' })).rejects.toThrow(
      'byte-limit',
    );
    await expect(http()(endpoint, { body: new URLSearchParams({ a: '1' }) })).rejects.toThrow('invalid-body');
    expect(fetchBoundary).not.toHaveBeenCalled();
  });
  it('does not follow redirect responses and cancels their body', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    fetchBoundary.mockResolvedValue(
      new Response(body, { status: 307, headers: { Location: 'https://other.invalid' } }),
    );
    await expect(http()(endpoint)).rejects.toThrow('redirect-denied');
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchBoundary).toHaveBeenCalledOnce();
  });
  it('preserves bodyless responses without manufacturing a stream', async () => {
    const original = new Response(null, { status: 204 });
    fetchBoundary.mockResolvedValue(original);
    expect(await http()(endpoint)).toBe(original);
  });
  it('bounds the whole incoming stream and cancels it on overflow', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(20));
      },
      cancel,
    });
    fetchBoundary.mockResolvedValue(new Response(body));
    const response = await http(new ToolAllowance({ messageBytes: 10 }))(endpoint);
    await expect(response.text()).rejects.toThrow('transport-failed');
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('charges response bytes against the same aggregate request allowance', async () => {
    fetchBoundary.mockResolvedValue(new Response('12345678'));
    const response = await http(new ToolAllowance({ transportBytes: 10 }))(endpoint, { body: '12345' });
    await expect(response.text()).rejects.toThrow('transport-failed');
  });
  it('cancels the underlying reader when its consumer stops', async () => {
    const cancel = vi.fn();
    fetchBoundary.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ cancel })));
    const response = await http()(endpoint);
    await response.body?.cancel();
    expect(cancel).toHaveBeenCalled();
  });
  it('propagates both request and lifetime cancellation into the native fetch signal', async () => {
    const lifetime = new AbortController();
    const request = new AbortController();
    fetchBoundary.mockImplementation(
      async (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
            once: true,
          });
        }),
    );
    const pending = http(new ToolAllowance(), lifetime.signal)(endpoint, { signal: request.signal });
    request.abort();
    await expect(pending).rejects.toThrow('Aborted');
    const second = http(new ToolAllowance(), lifetime.signal)(endpoint);
    lifetime.abort();
    await expect(second).rejects.toThrow('Aborted');
  });
  it('refuses already-expired budgets before network I/O', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const allowance = new ToolAllowance({ lifetimeMs: 1 });
    clock.mockReturnValue(1);
    await expect(http(allowance)(endpoint)).rejects.toThrow('deadline');
    expect(fetchBoundary).not.toHaveBeenCalled();
  });
});
