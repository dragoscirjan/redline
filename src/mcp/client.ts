import { setImmediate as yieldImmediate } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ListToolsResultSchema, CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { Effect, type Scope } from 'effect';
import type { CapturedRevision } from '../revision-source/types.ts';
import type { SchemaValidator } from '../schema.ts';
import { callCapturedTool, type CapturedToolCall } from './captured-source.ts';
import {
  McpFailure,
  ToolAllowance,
  configuration,
  failure,
  keys,
  name,
  record,
  type ExecutionProfile,
  type McpLimits,
  type McpObservation,
  type McpServerConfiguration,
  type McpSession,
  type McpToolCatalog,
  type McpToolDefinition,
  type McpToolResult,
} from './contracts.ts';
import { compileSchema, jsonBytes } from './schema.ts';
import { boundedFetch, OwnedStdioTransport } from './transports.ts';

export type { McpServerConfiguration, McpSession, McpToolCall, McpToolCatalog, McpToolResult } from './contracts.ts';
/** Re-arm native timers against one monotonic deadline without truncating large finite limits. */
function scheduleDeadline(timeout: number, callback: () => void, unref = false): () => void {
  if (!Number.isFinite(timeout)) return () => undefined;
  const deadline = performance.now() + timeout;
  let timer: ReturnType<typeof setTimeout>;
  const arm = (): void => {
    timer = setTimeout(
      () => {
        if (performance.now() >= deadline) callback();
        else arm();
      },
      Math.min(2_147_483_647, Math.max(1, Math.ceil(deadline - performance.now()))),
    );
    if (unref) timer.unref();
  };
  arm();
  return () => clearTimeout(timer);
}
interface DiscoveredTool {
  readonly definition: McpToolDefinition;
  readonly input: SchemaValidator;
  readonly output?: SchemaValidator;
}
interface McpAcquisition {
  readonly session: McpSession;
  readonly release: () => void;
}
interface SessionState {
  readonly configuration: McpServerConfiguration;
  readonly sdk: Client;
  readonly transport: Transport;
  readonly abort: AbortController;
  readonly tools: Map<string, DiscoveredTool>;
  discovered: boolean;
  discovery?: Promise<McpToolCatalog>;
  closed: boolean;
  closing?: Promise<void>;
  failure?: McpFailure;
  active: number;
  readonly cancelLifetime: () => void;
}
export interface McpRuntimeOptions {
  readonly profile: ExecutionProfile;
  readonly limits?: Partial<McpLimits>;
}

export class McpClient {
  private readonly profile: ExecutionProfile;
  private readonly allowance: ToolAllowance;
  private readonly sessions = new WeakMap<object, SessionState>();
  private readonly ids = new Set<string>();
  private readonly required = new Set<string>();
  private readonly events: McpObservation[] = [];
  private readonly lifetime = new AbortController();
  constructor(options: McpRuntimeOptions) {
    const input = record(options);
    if (
      Object.keys(input).some((key) => !['profile', 'limits'].includes(key)) ||
      (input.profile !== 'local' && input.profile !== 'docker' && input.profile !== 'untrusted-ci')
    )
      throw new McpFailure('invalid-profile');
    this.profile = input.profile;
    this.allowance = new ToolAllowance(options.limits);
  }
  connect(value: unknown): Effect.Effect<McpSession, Error, Scope.Scope> {
    return Effect.acquireRelease(Effect.try({ try: () => this.prepare(value), catch: failure }), (acquisition) =>
      Effect.promise(async () => {
        acquisition.release();
        await this.close(acquisition.session);
      }),
    ).pipe(
      Effect.flatMap(({ session, release }) =>
        Effect.tryPromise({
          try: (signal) =>
            this.operation(
              this.state(session),
              'connect',
              this.allowance.limits.connectMs,
              signal,
              async (state, signal) => {
                await state.sdk.connect(state.transport, {
                  signal,
                  timeout: this.sdkTimeout(this.allowance.limits.connectMs),
                });
                return session;
              },
              release,
            ),
          catch: failure,
        }),
      ),
    );
  }
  listTools(session: unknown): Effect.Effect<McpToolCatalog, Error> {
    return Effect.tryPromise({
      try: async (signal) => {
        const state = this.state(session);
        if (state.discovered) return this.catalog(state);
        state.discovery ??= this.operation(
          state,
          'discover',
          this.allowance.limits.callMs,
          signal,
          async (_state, signal) => {
            const cursors = new Set<string>();
            let cursor: string | undefined;
            for (let page = 0; page < this.allowance.limits.pages; page++) {
              if (page > 0) this.allowance.attempt();
              // Use the SDK request API so pagination cannot replace its last-page output-validator cache.
              const result = await state.sdk.request(
                { method: 'tools/list', params: cursor === undefined ? {} : { cursor } },
                ListToolsResultSchema,
                { signal, timeout: this.sdkTimeout(this.allowance.limits.callMs) },
              );
              for (const tool of result.tools) {
                // Yield between bounded schema compilations so cancellation is not delayed until a whole page completes.
                await yieldImmediate(undefined, { signal });
                if (state.closed) throw new McpFailure('invalid-session');
                name(tool.name);
                if (state.tools.has(tool.name)) throw new McpFailure('tool-collision');
                this.allowance.chargeCatalog(jsonBytes(tool, this.allowance.limits.catalogBytes));
                const input = await Effect.runPromise(
                  compileSchema(tool.inputSchema, this.allowance.limits.schemaBytes),
                  { signal },
                );
                const output =
                  tool.outputSchema === undefined
                    ? undefined
                    : await Effect.runPromise(compileSchema(tool.outputSchema, this.allowance.limits.schemaBytes), {
                        signal,
                      });
                if (tool.execution?.taskSupport === 'required') throw new McpFailure('unsupported-task-tool');
                const definition: McpToolDefinition = {
                  connectionId: state.configuration.id,
                  name: tool.name,
                  inputSchema: tool.inputSchema,
                  ...(tool.description === undefined ? {} : { description: tool.description }),
                  ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
                };
                state.tools.set(tool.name, { definition, input, ...(output === undefined ? {} : { output }) });
              }
              cursor = result.nextCursor;
              if (cursor === undefined) {
                if (state.configuration.tools.some((tool) => !state.tools.has(tool.name)))
                  throw new McpFailure('missing-tool');
                state.discovered = true;
                return this.catalog(state);
              }
              if (cursors.has(cursor)) throw new McpFailure('discovery-cycle');
              cursors.add(cursor);
            }
            throw new McpFailure('page-limit');
          },
        );
        await state.discovery;
        return this.catalog(this.state(session));
      },
      catch: failure,
    });
  }
  callTool(session: unknown, call: unknown): Effect.Effect<McpToolResult, Error> {
    return Effect.tryPromise({
      try: async (signal) => {
        const state = this.state(session);
        const observed = this.events.length;
        try {
          const request = record(call);
          keys(request, ['name', 'arguments']);
          const toolName = name(request.name);
          if (!state.discovered) throw new McpFailure('discovery-required');
          if (!state.configuration.tools.some((tool) => tool.name === toolName)) throw new McpFailure('tool-denied');
          const tool = state.tools.get(toolName);
          jsonBytes(request.arguments, this.allowance.limits.argumentBytes);
          if (tool === undefined || !tool.input(request.arguments)) throw new McpFailure('invalid-arguments');
          return await this.operation(state, 'call', this.allowance.limits.callMs, signal, async (_state, signal) => {
            const result = await state.sdk.request(
              { method: 'tools/call', params: { name: toolName, arguments: record(request.arguments) } },
              CallToolResultSchema,
              { signal, timeout: this.sdkTimeout(this.allowance.limits.callMs) },
            );
            jsonBytes(result, this.allowance.limits.messageBytes);
            if (
              !result.isError &&
              tool.output !== undefined &&
              (result.structuredContent === undefined || !tool.output(result.structuredContent))
            )
              throw new McpFailure('invalid-result');
            const content = this.allowance.redact(result.content);
            const structuredContent =
              result.structuredContent === undefined ? undefined : this.allowance.redact(result.structuredContent);
            jsonBytes(
              { content, ...(structuredContent === undefined ? {} : { structuredContent }) },
              this.allowance.limits.messageBytes,
            );
            const changed =
              JSON.stringify(content) !== JSON.stringify(result.content) ||
              JSON.stringify(structuredContent) !== JSON.stringify(result.structuredContent);
            return {
              status: result.isError ? 'tool-error' : 'success',
              content,
              ...(structuredContent === undefined ? {} : { structuredContent }),
              redacted: changed,
            };
          });
        } catch (error) {
          if (
            !this.events
              .slice(observed)
              .some(
                (event) =>
                  event.connectionId === state.configuration.id && event.stage === 'call' && event.status === 'failed',
              )
          )
            this.events.push({
              connectionId: state.configuration.id,
              stage: 'call',
              status: 'failed',
              required: state.configuration.required,
            });
          throw error;
        }
      },
      catch: failure,
    });
  }
  callCapturedTool(capture: CapturedRevision, call: CapturedToolCall): Effect.Effect<McpToolResult, Error> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        yield* Effect.acquireRelease(Effect.try({ try: () => this.allowance.begin(), catch: failure }), (release) =>
          Effect.sync(release),
        );
        const deadline = new AbortController();
        const timeout = yield* Effect.try({ try: () => this.remaining(this.allowance.limits.callMs), catch: failure });
        yield* Effect.acquireRelease(
          Effect.sync(() => scheduleDeadline(timeout, () => deadline.abort())),
          (cancel) => Effect.sync(cancel),
        );
        const signal = AbortSignal.any([this.lifetime.signal, deadline.signal]);
        yield* Effect.try(() => signal.throwIfAborted());
        const raw = yield* callCapturedTool(capture, call, this.allowance, signal);
        return yield* Effect.try({
          try: () => {
            signal.throwIfAborted();
            const content = this.allowance.redact(raw);
            // Local capture scans/results do not consume the external MCP transport allowance.
            jsonBytes(content, this.allowance.limits.messageBytes);
            return { status: 'success' as const, content, redacted: JSON.stringify(content) !== JSON.stringify(raw) };
          },
          catch: failure,
        });
      }),
    ).pipe(
      Effect.mapError((error) => {
        if ('code' in error) {
          if (error.code === 'ENOENT') return new McpFailure('source-missing');
          if (error.code === 'EACCES' || error.code === 'EPERM') return new McpFailure('access-denied');
        }
        return failure(error);
      }),
    );
  }
  /** Trusted connection metadata, without exposing credentials or redacted routing identifiers. */
  isRequired(session: unknown): boolean {
    return this.state(session).configuration.required;
  }
  observations(): readonly McpObservation[] {
    return this.events.map((event) => ({ ...event, connectionId: String(this.allowance.redact(event.connectionId)) }));
  }
  securityWarnings(): readonly string[] {
    return [
      'MCP tools are not sandboxed by Redline and may access files, processes and networks. Approve their access before connecting.',
    ];
  }
  readiness(): { readonly warnings: readonly string[]; readonly requiredCapabilityFailure: boolean } {
    return {
      warnings: [
        ...new Set(
          this.events
            .filter((event) => !event.required && ['failed', 'tool-error'].includes(event.status))
            .map((event) => String(this.allowance.redact(event.connectionId))),
        ),
      ],
      requiredCapabilityFailure:
        (this.lifetime.signal.aborted && this.required.size > 0) ||
        this.events.some((event) => event.required && ['failed', 'tool-error'].includes(event.status)),
    };
  }
  usage(): ReturnType<ToolAllowance['snapshot']> {
    return this.allowance.snapshot();
  }
  private prepare(value: unknown): McpAcquisition {
    this.lifetime.signal.throwIfAborted();
    this.allowance.check();
    jsonBytes(value, this.allowance.limits.argumentBytes);
    const config = configuration(value, this.profile);
    if (this.ids.has(config.id)) throw new McpFailure('connection-collision');
    if (this.ids.size >= this.allowance.limits.connections) throw new McpFailure('connection-limit');
    const leave = this.allowance.begin();
    let admitted = true;
    const release = (): void => {
      if (admitted) {
        admitted = false;
        leave();
      }
    };
    try {
      return { session: this.prepareAdmitted(config), release };
    } catch (error) {
      release();
      throw error;
    }
  }
  private prepareAdmitted(config: McpServerConfiguration): McpSession {
    this.ids.add(config.id);
    this.allowance.register(config.transport.credentials);
    if (config.transport.kind === 'http') {
      const headers = new Headers(config.transport.credentials);
      this.allowance.register(Object.fromEntries(headers.entries()));
      const authorization = headers.get('authorization');
      const bearer = /^Bearer[ \t]+(.+)$/iu.exec(authorization ?? '')?.[1];
      if (bearer !== undefined) this.allowance.register({ bearer });
    }
    if (config.required) this.required.add(config.id);
    const abort = new AbortController();
    const lifetime = AbortSignal.any([this.lifetime.signal, abort.signal]);
    const transport =
      config.transport.kind === 'stdio'
        ? new OwnedStdioTransport(config.transport, this.allowance)
        : new StreamableHTTPClientTransport(new URL(config.transport.url), {
            fetch: boundedFetch(
              config.transport.url,
              { ...config.transport.headers, ...config.transport.credentials },
              this.allowance,
              lifetime,
            ),
            requestInit: { redirect: 'manual' },
            reconnectionOptions: {
              maxRetries: 0,
              maxReconnectionDelay: 0,
              initialReconnectionDelay: 0,
              reconnectionDelayGrowFactor: 1,
            },
          });
    const sdk = new Client({ name: 'redline', version: '1.2.2' }, { capabilities: {} });
    const cancelLifetime = scheduleDeadline(
      this.remaining(this.allowance.limits.lifetimeMs),
      () => {
        this.events.push({ connectionId: config.id, stage: 'connect', status: 'failed', required: config.required });
        this.lifetime.abort();
      },
      true,
    );
    const state: SessionState = {
      configuration: config,
      sdk,
      transport,
      abort,
      tools: new Map(),
      discovered: false,
      closed: false,
      active: 0,
      cancelLifetime,
    };
    const session = Object.freeze({ connectionId: config.id });
    this.sessions.set(session, state);
    const close = (): void => {
      void this.close(session).catch(() => undefined);
    };
    lifetime.addEventListener('abort', close, { once: true });
    sdk.onerror = (error) => {
      state.failure = failure(error);
      if (!state.closed && state.active === 0)
        this.events.push({ connectionId: config.id, stage: 'connect', status: 'failed', required: config.required });
      abort.abort();
    };
    sdk.onclose = () => {
      if (!state.closed) {
        this.events.push({ connectionId: config.id, stage: 'connect', status: 'failed', required: config.required });
        abort.abort();
      }
    };
    return session;
  }
  private state(session: unknown): SessionState {
    if (session === null || typeof session !== 'object') throw new McpFailure('invalid-session');
    const state = this.sessions.get(session);
    if (state === undefined || state.closed) throw new McpFailure('invalid-session');
    return state;
  }
  private catalog(state: SessionState): McpToolCatalog {
    const result = state.configuration.tools.flatMap((permission) => {
      const tool = state.tools.get(permission.name);
      if (tool === undefined) return [];
      const definition = tool.definition;
      if (
        this.allowance.redact(definition.connectionId) !== definition.connectionId ||
        this.allowance.redact(definition.name) !== definition.name
      )
        throw new McpFailure('routing-collision');
      return [
        {
          connectionId: definition.connectionId,
          name: definition.name,
          inputSchema: this.allowance.redact(definition.inputSchema),
          ...(definition.description === undefined
            ? {}
            : { description: String(this.allowance.redact(definition.description)) }),
          ...(definition.outputSchema === undefined
            ? {}
            : { outputSchema: this.allowance.redact(definition.outputSchema) }),
        },
      ];
    });
    jsonBytes(result, this.allowance.limits.catalogBytes);
    return result;
  }
  private async operation<T>(
    state: SessionState,
    stage: McpObservation['stage'],
    timeout: number,
    signal: AbortSignal,
    run: (state: SessionState, signal: AbortSignal) => Promise<T>,
    admission?: () => void,
  ): Promise<T> {
    const release = admission ?? this.allowance.begin();
    state.active++;
    const event = (status: McpObservation['status']): void => {
      this.events.push({ connectionId: state.configuration.id, required: state.configuration.required, stage, status });
    };
    event('attempted');
    const combined = new AbortController();
    const sources = [signal, this.lifetime.signal, state.abort.signal];
    const abort = (): void => {
      combined.abort();
      state.abort.abort();
    };
    let cancelDeadline: (() => void) | undefined;
    try {
      cancelDeadline = scheduleDeadline(this.remaining(timeout), abort);
      for (const source of sources) {
        source.addEventListener('abort', abort, { once: true });
        if (source.aborted) abort();
      }
      combined.signal.throwIfAborted();
      const result = await run(state, combined.signal);
      combined.signal.throwIfAborted();
      if (state.closed) throw new McpFailure('invalid-session');
      event(
        typeof result === 'object' && result !== null && 'status' in result && result.status === 'tool-error'
          ? 'tool-error'
          : 'success',
      );
      return result;
    } catch (error) {
      event('failed');
      // Once a wire operation fails, do not reuse a possibly inconsistent conversation or retry it.
      state.abort.abort();
      throw state.failure ?? failure(error);
    } finally {
      cancelDeadline?.();
      for (const source of sources) source.removeEventListener('abort', abort);
      state.active--;
      release();
    }
  }
  private sdkTimeout(timeout: number): number {
    // The SDK always creates a timer. Use the platform maximum, never its implicit 60s timeout.
    // Application scope cancellation still ends SDK work at the configured run deadline.
    return Math.min(2_147_483_647, this.remaining(timeout));
  }
  private remaining(timeout: number): number {
    const reserve = Math.min(2000, Math.floor(this.allowance.limits.lifetimeMs / 4));
    const remaining = Math.floor(this.allowance.deadline - performance.now() - reserve);
    if (remaining <= 0) throw new McpFailure('deadline');
    return Math.min(timeout, remaining);
  }
  private close(session: McpSession): Promise<void> {
    const state = this.sessions.get(session);
    if (state === undefined) return Promise.resolve();
    if (state.closing !== undefined) return state.closing;
    state.closed = true;
    state.cancelLifetime();
    state.closing = (async () => {
      try {
        const transport = state.transport;
        if (
          transport instanceof StreamableHTTPClientTransport &&
          transport.sessionId !== undefined &&
          !state.abort.signal.aborted &&
          !this.lifetime.signal.aborted
        ) {
          const remaining = Math.floor(this.allowance.deadline - performance.now());
          if (remaining <= 0) throw new McpFailure('cleanup-failed');
          const duration = Math.min(1000, Math.max(1, Math.floor(this.allowance.limits.lifetimeMs / 6)), remaining);
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              transport.terminateSession(),
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new McpFailure('cleanup-failed')), duration);
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        }
      } finally {
        try {
          await state.sdk.close();
        } finally {
          try {
            await state.transport.close();
          } finally {
            state.tools.clear();
          }
        }
      }
    })().catch(() => {
      this.events.push({
        connectionId: state.configuration.id,
        stage: 'connect',
        status: 'failed',
        required: state.configuration.required,
      });
      throw new McpFailure('cleanup-failed');
    });
    return state.closing;
  }
}
