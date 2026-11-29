import { Effect, type Scope } from 'effect';
import { setImmediate as yieldImmediate } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ListToolsResultSchema, CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { ValidateFunction } from 'ajv';
import type { CapturedRevision } from '../revision-source/types.ts';
import { callCapturedTool, type CapturedToolCall } from './captured-source.ts';
import {
  McpFailure, ToolAllowance, configuration, failure, keys, name, record,
  type ExecutionProfile, type McpLimits, type McpObservation, type McpServerConfiguration,
  type McpSession, type McpToolCatalog, type McpToolDefinition, type McpToolResult,
} from './contracts.ts';
import { compileSchema, jsonBytes } from './schema.ts';
import { boundedFetch, OwnedStdioTransport } from './transports.ts';

export type { McpServerConfiguration, McpSession, McpToolCall, McpToolCatalog, McpToolResult } from './contracts.ts';
interface DiscoveredTool { readonly definition: McpToolDefinition; readonly input: ValidateFunction; readonly output?: ValidateFunction }
interface SessionState {
  readonly configuration: McpServerConfiguration;
  readonly sdk: Client;
  readonly transport: Transport;
  readonly abort: AbortController;
  readonly tools: Map<string, DiscoveredTool>;
  discovered: boolean;
  closed: boolean;
  closing?: Promise<void>;
  failure?: McpFailure;
  busy: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
}
export interface McpRuntimeOptions { readonly profile: ExecutionProfile; readonly limits?: Partial<McpLimits> }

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
    if (Object.keys(input).some(key => !['profile', 'limits'].includes(key))
      || (input.profile !== 'local' && input.profile !== 'docker' && input.profile !== 'untrusted-ci')) throw new McpFailure('invalid-profile');
    this.profile = input.profile;
    this.allowance = new ToolAllowance(options.limits);

  }
  connect(value: unknown): Effect.Effect<McpSession, Error, Scope.Scope> {
    return Effect.acquireRelease(
      Effect.try({ try: () => this.prepare(value), catch: failure }),
      session => Effect.promise(() => this.close(session)),
    ).pipe(Effect.flatMap(session => Effect.tryPromise({
      try: signal => this.operation(this.state(session), 'connect', this.allowance.limits.connectMs, signal, async (state, signal) => {
        await state.sdk.connect(state.transport, { signal, timeout: this.allowance.limits.connectMs });
        return session;
      }), catch: failure,
    })));
  }
  listTools(session: unknown): Effect.Effect<McpToolCatalog, Error> {
    return Effect.tryPromise({ try: async signal => {
      const state = this.state(session);
      if (state.discovered) return this.catalog(state);
      return this.operation(state, 'discover', this.allowance.limits.callMs, signal, async (_state, signal) => {
        const cursors = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < this.allowance.limits.pages; page++) {
          if (page > 0) this.allowance.attempt();
          // Use the SDK request API so pagination cannot replace its last-page output-validator cache.
          const result = await state.sdk.request({ method: 'tools/list', params: cursor === undefined ? {} : { cursor } },
            ListToolsResultSchema, { signal, timeout: this.allowance.limits.callMs });
          for (const tool of result.tools) {
            // Yield between bounded schema compilations so cancellation is not delayed until a whole page completes.
            await yieldImmediate(undefined, { signal });
            name(tool.name);
            if (state.tools.has(tool.name)) throw new McpFailure('tool-collision');
            this.allowance.chargeCatalog(jsonBytes(tool, this.allowance.limits.catalogBytes));
            const input = compileSchema(tool.inputSchema, this.allowance.limits.schemaBytes);
            const output = tool.outputSchema === undefined ? undefined : compileSchema(tool.outputSchema, this.allowance.limits.schemaBytes);
            if (tool.execution?.taskSupport === 'required') throw new McpFailure('unsupported-task-tool');
            const definition: McpToolDefinition = { connectionId: state.configuration.id, name: tool.name,
              inputSchema: tool.inputSchema, ...(tool.description === undefined ? {} : { description: tool.description }),
              ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }) };
            state.tools.set(tool.name, { definition, input, ...(output === undefined ? {} : { output }) });
          }
          cursor = result.nextCursor;
          if (cursor === undefined) {
            if (state.configuration.tools.some(tool => !state.tools.has(tool.name))) throw new McpFailure('missing-tool');
            state.discovered = true;
            return this.catalog(state);
          }
          if (cursors.has(cursor)) throw new McpFailure('discovery-cycle');
          cursors.add(cursor);
        }
        throw new McpFailure('page-limit');
      });
    }, catch: failure });
  }
  callTool(session: unknown, call: unknown): Effect.Effect<McpToolResult, Error> {
    return Effect.tryPromise({ try: signal => {
      const state = this.state(session);
      return this.operation(state, 'call', this.allowance.limits.callMs, signal, async (_state, signal) => {
        const request = record(call); keys(request, ['name', 'arguments']);
        const toolName = name(request.name);
        if (!state.discovered) throw new McpFailure('discovery-required');
        if (!state.configuration.tools.some(tool => tool.name === toolName)) throw new McpFailure('tool-denied');
        const tool = state.tools.get(toolName);
        jsonBytes(request.arguments, this.allowance.limits.argumentBytes);
        if (tool === undefined || !tool.input(request.arguments)) throw new McpFailure('invalid-arguments');
        const result = await state.sdk.request({ method: 'tools/call', params: { name: toolName, arguments: record(request.arguments) } },
          CallToolResultSchema, { signal, timeout: this.allowance.limits.callMs });
        jsonBytes(result, this.allowance.limits.messageBytes);
        if (!result.isError && tool.output !== undefined
          && (result.structuredContent === undefined || !tool.output(result.structuredContent))) throw new McpFailure('invalid-result');
        const content = this.allowance.redact(result.content);
        const structuredContent = result.structuredContent === undefined ? undefined : this.allowance.redact(result.structuredContent);
        jsonBytes({ content, ...(structuredContent === undefined ? {} : { structuredContent }) }, this.allowance.limits.messageBytes);
        const changed = JSON.stringify(content) !== JSON.stringify(result.content)
          || JSON.stringify(structuredContent) !== JSON.stringify(result.structuredContent);
        return { status: result.isError ? 'tool-error' : 'success', content,
          ...(structuredContent === undefined ? {} : { structuredContent }), redacted: changed };
      });
    }, catch: failure });
  }
  callCapturedTool(capture: CapturedRevision, call: CapturedToolCall): Effect.Effect<McpToolResult, Error> {
    return Effect.tryPromise({ try: async signal => {
      const release = this.allowance.begin();
      try {
        const combined = AbortSignal.any([signal, this.lifetime.signal, AbortSignal.timeout(this.remaining(this.allowance.limits.callMs))]);
        combined.throwIfAborted();
        const raw = await callCapturedTool(capture, call, this.allowance, combined);
        combined.throwIfAborted();
        const content = this.allowance.redact(raw);
        this.allowance.chargeBytes(jsonBytes(content, this.allowance.limits.messageBytes));
        return { status: 'success', content, redacted: JSON.stringify(content) !== JSON.stringify(raw) };
      } finally { release(); }
    }, catch: failure });
  }
  observations(): readonly McpObservation[] {
    return this.events.map(event => ({ ...event, connectionId: String(this.allowance.redact(event.connectionId)) }));
  }
  securityWarnings(): readonly string[] {
    return ['MCP tools are not sandboxed by Redline and may access files, processes and networks. Approve their access before connecting.'];
  }
  readiness(): { readonly warnings: readonly string[]; readonly requiredCapabilityFailure: boolean } {
    return {
      warnings: [...new Set(this.events.filter(event => !event.required && ['failed', 'tool-error'].includes(event.status))
        .map(event => String(this.allowance.redact(event.connectionId))))],
      requiredCapabilityFailure: (this.lifetime.signal.aborted && this.required.size > 0) || this.events.some(event => event.required && ['failed', 'tool-error'].includes(event.status)),
    };
  }
  usage(): ReturnType<ToolAllowance['snapshot']> { return this.allowance.snapshot(); }
  private prepare(value: unknown): McpSession {
    this.lifetime.signal.throwIfAborted(); this.allowance.check();
    jsonBytes(value, this.allowance.limits.argumentBytes);
    const config = configuration(value, this.profile);
    if (this.ids.has(config.id)) throw new McpFailure('connection-collision');
    if (this.ids.size >= this.allowance.limits.connections) throw new McpFailure('connection-limit');
    this.ids.add(config.id); this.allowance.register(config.transport.credentials);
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
    const transport = config.transport.kind === 'stdio' ? new OwnedStdioTransport(config.transport, this.allowance)
      : new StreamableHTTPClientTransport(new URL(config.transport.url), {
        fetch: boundedFetch(config.transport.url, { ...config.transport.headers, ...config.transport.credentials }, this.allowance, lifetime),
        requestInit: { redirect: 'manual' },
        reconnectionOptions: { maxRetries: 0, maxReconnectionDelay: 0, initialReconnectionDelay: 0, reconnectionDelayGrowFactor: 1 },
      });
    const sdk = new Client({ name: 'redline', version: '1.2.2' }, { capabilities: {} });
    const timer = setTimeout(() => {
      this.events.push({ connectionId: config.id, stage: 'connect', status: 'failed', required: config.required });
      this.lifetime.abort();
    }, this.remaining(this.allowance.limits.lifetimeMs));
    timer.unref();
    const state: SessionState = { configuration: config, sdk, transport, abort, tools: new Map(), discovered: false, closed: false, busy: false, timer };
    const session = Object.freeze({ connectionId: config.id });
    this.sessions.set(session, state);
    const close = (): void => { void this.close(session).catch(() => undefined); };
    lifetime.addEventListener('abort', close, { once: true });
    sdk.onerror = error => {
      state.failure = failure(error);
      if (!state.closed && !state.busy) this.events.push({ connectionId: config.id, stage: 'connect', status: 'failed', required: config.required });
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
    const result = state.configuration.tools.flatMap(permission => {
      const tool = state.tools.get(permission.name);
      if (tool === undefined) return [];
      const definition = tool.definition;
      return [{ connectionId: String(this.allowance.redact(definition.connectionId)), name: String(this.allowance.redact(definition.name)),
        inputSchema: this.allowance.redact(definition.inputSchema),
        ...(definition.description === undefined ? {} : { description: String(this.allowance.redact(definition.description)) }),
        ...(definition.outputSchema === undefined ? {} : { outputSchema: this.allowance.redact(definition.outputSchema) }) }];
    });
    jsonBytes(result, this.allowance.limits.catalogBytes);
    return result;
  }
  private async operation<T>(state: SessionState, stage: McpObservation['stage'], timeout: number, signal: AbortSignal,
    run: (state: SessionState, signal: AbortSignal) => Promise<T>): Promise<T> {
    if (state.busy) throw new McpFailure('busy');
    const release = this.allowance.begin();
    state.busy = true;
    const event = (status: McpObservation['status']): void => {
      this.events.push({ connectionId: state.configuration.id, required: state.configuration.required, stage, status });
    };
    event('attempted');
    try {
      const combined = AbortSignal.any([signal, this.lifetime.signal, state.abort.signal, AbortSignal.timeout(this.remaining(timeout))]);
      combined.throwIfAborted();
      const result = await run(state, combined);
      combined.throwIfAborted();
      event(typeof result === 'object' && result !== null && 'status' in result && result.status === 'tool-error' ? 'tool-error' : 'success');
      return result;
    } catch (error) {
      event('failed');
      // Once a wire operation fails, do not reuse a possibly inconsistent conversation or retry it.
      state.abort.abort();
      throw state.failure ?? failure(error);
    } finally { state.busy = false; release(); }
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
    clearTimeout(state.timer);
    state.closing = (async () => {
      try { await state.sdk.close(); }
      finally { await state.transport.close(); state.tools.clear(); }
    })().catch(() => {
      this.events.push({ connectionId: state.configuration.id, stage: 'connect', status: 'failed', required: state.configuration.required });
      throw new McpFailure('cleanup-failed');
    });
    return state.closing;
  }
}
