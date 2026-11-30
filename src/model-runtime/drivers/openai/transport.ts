import OpenAI from 'openai';
import { ModelFailure, type ModelRequest, type ResolvedModelBinding } from '../../types.ts';

function exposes(value: unknown, secret: string): boolean {
  if (typeof value === 'string') return value.includes(secret);
  if (Array.isArray(value)) return value.some(item => exposes(item, secret));
  if (value !== null && typeof value === 'object') return Object.entries(value).some(([key, item]) => key.includes(secret) || exposes(item, secret));
  return false;
}

/** Keep SDK serialization/protocols, but authorize the destination, headers and byte bounds at dispatch. */
export function createClient(binding: ResolvedModelBinding, request: ModelRequest, deadline: number): OpenAI {
  const route = binding.protocol === 'openai-chat-completions' ? 'chat/completions' : 'responses';
  const expected = new URL(`${binding.baseURL.replace(/\/+$/u, '')}/${route}`).href;
  const secret = binding.credential.kind === 'api-key' ? binding.credential.value : undefined;
  return new OpenAI({
    baseURL: binding.baseURL, apiKey: 'redline-explicit-auth', adminAPIKey: null, organization: null, project: null, webhookSecret: null,
    maxRetries: 0, timeout: request.limits.timeoutMs, logLevel: 'off',
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? new URL(input).href : input instanceof URL ? input.href : input.url;
      if (url !== expected || init?.method !== 'POST' || typeof init.body !== 'string') throw new ModelFailure('invalid-request');
      if (Buffer.byteLength(init.body) > request.limits.maxRequestBytes) throw new ModelFailure('invalid-request');
      if (secret !== undefined && exposes(JSON.parse(init.body), secret)) throw new ModelFailure('credential-exposure');
      // Discard SDK/ambient custom headers. Credentials belong only to this binding and this exact origin.
      const headers = new Headers({ 'content-type': 'application/json', accept: 'application/json' });
      if (secret !== undefined) headers.set('authorization', `Bearer ${secret}`);
      if (performance.now() >= deadline) throw new ModelFailure('timeout');
      const response = await fetch(url, { method: 'POST', body: init.body, headers, redirect: 'manual', credentials: 'omit',
        ...(init.signal === undefined ? {} : { signal: init.signal }) });
      if (!response.ok) { await response.body?.cancel(); throw new ModelFailure('provider', response.status); }
      if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
        await response.body?.cancel(); throw new ModelFailure('invalid-response');
      }
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        if (reader === undefined) throw new ModelFailure('invalid-response');
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > request.limits.maxResponseBytes) throw new ModelFailure('invalid-response');
          chunks.push(next.value);
        }
      } finally { await reader?.cancel().catch(() => {}); reader?.releaseLock(); }
      const bytes = Buffer.concat(chunks);
      let parsed: unknown;
      try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new ModelFailure('invalid-response'); }
      if (secret !== undefined && exposes(parsed, secret)) throw new ModelFailure('credential-exposure');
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
