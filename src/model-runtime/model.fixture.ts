import type { ModelProtocol, ModelRequest, ResolvedModelBinding } from './types.ts';

export function fixtureBinding(
  baseURL = 'http://127.0.0.1:12345/v1',
  protocol: ModelProtocol = 'openai-chat-completions',
): ResolvedModelBinding {
  return {
    id: 'review',
    driver: 'openai',
    protocol,
    provider: 'loopback',
    baseURL,
    model: 'fixture-model',
    credential: { kind: 'none' },
    capabilities: {
      tools: true,
      strictJson: true,
      temperature: true,
      reasoningEfforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      reasoningSummaries: protocol === 'openai-responses' ? ['auto', 'concise', 'detailed'] : [],
    },
  };
}

export function fixtureRequest(): ModelRequest {
  return {
    messages: [{ role: 'user', content: 'Synthetic review input.' }],
    tools: [],
    output: { mode: 'text' },
    maxOutputTokens: 128,
    limits: { timeoutMs: 2_000, maxRequestBytes: 65_536, maxResponseBytes: 65_536 },
  };
}
