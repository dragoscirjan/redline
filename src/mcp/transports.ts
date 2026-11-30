import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import type { Transport, FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { McpFailure, type McpServerConfiguration, type ToolAllowance } from './contracts.ts';
import { jsonBytes } from './schema.ts';

type StdioConfiguration = Extract<McpServerConfiguration['transport'], { kind: 'stdio' }>;

/** Only the SDK protocol client is used. This transport avoids its stdio helper's ambient environment merge. */
export class OwnedStdioTransport implements Transport {
  onclose?: Transport['onclose'];
  onerror?: Transport['onerror'];
  onmessage?: Transport['onmessage'];
  private child: ChildProcessWithoutNullStreams | undefined;
  private exited: Promise<void> = Promise.resolve();
  private closing: Promise<void> | undefined;
  private readonly buffer: ReadBuffer;
  private readonly configuration: StdioConfiguration;
  private readonly allowance: ToolAllowance;
  constructor(configuration: StdioConfiguration, allowance: ToolAllowance) {
    this.configuration = configuration;
    this.allowance = allowance;
    this.buffer = new ReadBuffer({ maxBufferSize: allowance.limits.messageBytes + 2 });
  }
  async start(): Promise<void> {
    if (this.closing !== undefined) throw new McpFailure('session-closed');
    if (this.child !== undefined) throw new McpFailure('already-started');
    // Windows process-tree ownership requires a separately tested implementation, not a direct-child-only claim.
    if (process.platform === 'win32') throw new McpFailure('unsupported-stdio-platform');
    const config = this.configuration;
    const child = spawn(config.executable, [...config.args], {
      cwd: config.cwd,
      env: { ...config.environment, ...config.credentials },
      shell: false,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.exited = new Promise((resolve) =>
      child.once('close', () => {
        this.onclose?.();
        resolve();
      }),
    );
    child.once('error', () => {
      this.onerror?.(new McpFailure('launch-failed'));
    });
    const fail = (): void => {
      this.onerror?.(new McpFailure('transport-failed'));
      void this.close().catch(() => this.onerror?.(new McpFailure('cleanup-failed')));
    };
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        this.allowance.chargeBytes(chunk.length);
        // Drain newline-delimited frames before appending the next one. Chunks are not messages.
        for (let start = 0; start < chunk.length;) {
          this.allowance.check();
          const newline = chunk.indexOf(10, start);
          const end = newline < 0 ? chunk.length : newline + 1;
          this.buffer.append(chunk.subarray(start, end));
          const message = this.buffer.readMessage();
          if (message !== null) {
            jsonBytes(message, this.allowance.limits.messageBytes);
            this.onmessage?.(message);
          }
          start = end;
        }
      } catch {
        fail();
      }
    });
    // Never forward server diagnostics. Even discarded output counts against the shared allowance.
    child.stderr.on('data', (chunk: Buffer) => {
      try {
        this.allowance.chargeBytes(chunk.length);
      } catch {
        fail();
      }
    });
    child.stdin.on('error', () => this.onerror?.(new McpFailure('transport-failed')));
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => reject(new McpFailure('launch-failed')));
    });
  }
  async send(message: JSONRPCMessage): Promise<void> {
    const child = this.child;
    if (child === undefined || this.closing !== undefined) throw new McpFailure('session-closed');
    jsonBytes(message, this.allowance.limits.messageBytes);
    const serialized = serializeMessage(message);
    this.allowance.chargeBytes(Buffer.byteLength(serialized));
    await new Promise<void>((resolve, reject) =>
      child.stdin.write(serialized, (error) => {
        if (error) reject(new McpFailure('transport-failed'));
        else resolve();
      }),
    );
  }
  close(): Promise<void> {
    this.closing ??= this.stop();
    return this.closing;
  }
  private async stop(): Promise<void> {
    const child = this.child;
    if (child === undefined) return;
    const kill = (signal: NodeJS.Signals): void => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH'))
          throw new McpFailure('cleanup-failed');
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      kill('SIGTERM');
      try {
        await Promise.race([
          this.exited,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, Math.min(300, Math.floor(this.allowance.limits.lifetimeMs / 12)));
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      // Kill the owned group even when its leader already exited, to include descendants that kept no pipes open.
      kill('SIGKILL');
      await Promise.race([
        this.exited,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new McpFailure('cleanup-failed')),
            Math.min(700, Math.floor(this.allowance.limits.lifetimeMs / 6)),
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.buffer.clear();
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    }
  }
}

/** Guard both JSON and SSE response bytes before the SDK can buffer or parse them. */
export function boundedFetch(
  url: string,
  headers: Readonly<Record<string, string>>,
  allowance: ToolAllowance,
  lifetime: AbortSignal,
): FetchLike {
  const endpoint = new URL(url);
  return async (input, init = {}) => {
    if (new URL(input).href !== endpoint.href) throw new McpFailure('destination-denied');
    allowance.check();
    if (typeof init.body === 'string') {
      const bytes = Buffer.byteLength(init.body);
      if (bytes > allowance.limits.messageBytes) throw new McpFailure('byte-limit');
      allowance.chargeBytes(bytes);
    } else if (init.body !== undefined && init.body !== null) throw new McpFailure('invalid-body');
    const signal = AbortSignal.any([lifetime, ...(init.signal ? [init.signal] : [])]);
    const requestHeaders = new Headers(init.headers);
    for (const [key, value] of Object.entries(headers)) requestHeaders.set(key, value);
    const response = await fetch(endpoint, {
      ...init,
      headers: requestHeaders,
      signal,
      redirect: 'manual',
      credentials: 'omit',
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new McpFailure('redirect-denied');
    }
    if (response.body === null) return response;
    const reader = response.body.getReader();
    let responseBytes = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            controller.close();
            return;
          }
          responseBytes += chunk.value.byteLength;
          allowance.chargeBytes(chunk.value.byteLength);
          // A stream is deliberately bounded as a whole, not only by its individual SSE events.
          if (responseBytes > allowance.limits.messageBytes) throw new McpFailure('byte-limit');
          controller.enqueue(chunk.value);
        } catch {
          await reader.cancel().catch(() => undefined);
          controller.error(new McpFailure('transport-failed'));
        }
      },
      async cancel() {
        await reader.cancel().catch(() => undefined);
      },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
