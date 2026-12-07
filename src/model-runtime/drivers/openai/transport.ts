import OpenAI, { type ClientOptions } from 'openai';
import { rejectNative } from '../../rejection.ts';
import { ModelFailure, type ModelRequest, type ResolvedModelBinding } from '../../types.ts';

export function exposesCredential(value: unknown, secret: string): boolean {
  // Transport byte caps bound this parsed JSON; depth must not consume the JavaScript call stack.
  const pending: unknown[] = [value];
  while (pending.length !== 0) {
    const item = pending.pop();
    if (typeof item === 'string') {
      if (item.includes(secret)) return true;
    } else if (Array.isArray(item)) {
      for (const child of item) pending.push(child);
    } else if (item !== null && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (key.includes(secret)) return true;
        pending.push(child);
      }
    }
  }
  return false;
}

/** Inspect decoded JSON before schema rejection can retain it for a corrective turn. */
export function guardJsonCredential(value: string, secret: string | undefined): void {
  if (secret === undefined) return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(value);
  } catch {
    return;
  }
  if (exposesCredential(decoded, secret)) throw new ModelFailure('credential-exposure');
}

/** Effect owns deadlines, including durations that overflow native SDK timers. */
class ScopedOpenAI extends OpenAI {
  private readonly dispatchFetch: NonNullable<ClientOptions['fetch']>;
  constructor(options: ClientOptions & { fetch: NonNullable<ClientOptions['fetch']> }) {
    super(options);
    this.dispatchFetch = options.fetch;
  }
  override fetchWithTimeout(
    ...[input, init, _milliseconds, controller]: Parameters<OpenAI['fetchWithTimeout']>
  ): Promise<Response> {
    return this.dispatchFetch(input, {
      ...init,
      ...(init?.method === undefined ? {} : { method: init.method.toUpperCase() }),
      signal: AbortSignal.any([controller.signal, ...(init?.signal ? [init.signal] : [])]),
    });
  }
}

/** Keep SDK serialization/protocols, but authorize the destination, headers and byte bounds at dispatch. */
export function createClient(binding: ResolvedModelBinding, request: ModelRequest, deadline: number): OpenAI {
  const route = binding.protocol === 'openai-chat-completions' ? 'chat/completions' : 'responses';
  const expected = new URL(`${binding.baseURL.replace(/\/+$/u, '')}/${route}`).href;
  const secret = binding.credential.kind === 'api-key' ? binding.credential.value : undefined;
  return new ScopedOpenAI({
    baseURL: binding.baseURL,
    apiKey: 'redline-explicit-auth',
    adminAPIKey: null,
    organization: null,
    project: null,
    webhookSecret: null,
    maxRetries: 0,
    timeout: request.limits.timeoutMs,
    logLevel: 'off',
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? new URL(input).href : input instanceof URL ? input.href : input.url;
      if (url !== expected || init?.method !== 'POST' || typeof init.body !== 'string')
        throw new ModelFailure('invalid-request');
      if (Buffer.byteLength(init.body) > request.limits.maxRequestBytes) throw new ModelFailure('invalid-request');
      if (secret !== undefined && exposesCredential(JSON.parse(init.body), secret))
        throw new ModelFailure('credential-exposure');
      // Discard SDK/ambient custom headers. Credentials belong only to this binding and this exact origin.
      const headers = new Headers({ 'content-type': 'application/json', accept: 'application/json' });
      if (secret !== undefined) headers.set('authorization', `Bearer ${secret}`);
      if (performance.now() >= deadline) throw new ModelFailure('timeout');
      const response = await fetch(url, {
        method: 'POST',
        body: init.body,
        headers,
        redirect: 'manual',
        credentials: 'omit',
        ...(init.signal === undefined ? {} : { signal: init.signal }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ModelFailure('provider', response.status);
      }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        await response.body?.cancel();
        rejectNative('transport-content-type');
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        if (reader === undefined) rejectNative('transport-body');
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > request.limits.maxResponseBytes) rejectNative('transport-response-bytes');
          chunks.push(next.value);
        }
      } finally {
        await reader?.cancel().catch(() => {});
        reader?.releaseLock();
      }
      const bytes = Buffer.concat(chunks);
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch {
        rejectNative('transport-json');
      }
      if (secret !== undefined && exposesCredential(parsed, secret)) throw new ModelFailure('credential-exposure');
      return new Response(bytes, { status: response.status, headers: { 'content-type': 'application/json' } });
    },
  });
}

/** Never expose raw SDK bodies, headers, errors or causes containing selected credentials. */
export function modelFailure(error: unknown): ModelFailure {
  let current = error;
  for (let depth = 0; depth < 5; depth++) {
    if (current instanceof ModelFailure) return current;
    if (current instanceof OpenAI.APIConnectionTimeoutError) return new ModelFailure('timeout');
    if (current === null || typeof current !== 'object' || !('cause' in current)) break;
    current = current.cause;
  }
  return new ModelFailure('transport');
}
