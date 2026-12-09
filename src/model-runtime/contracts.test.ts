import { expect, it } from 'vitest';
import { parseModelBinding, parseModelRequest } from './contracts.ts';
import { fixtureBinding, fixtureRequest } from './model.fixture.ts';

it('accepts an explicit trusted native binding without discovering credentials or model capabilities', () => {
  const input = {
    id: 'review',
    driver: 'openai',
    protocol: 'openai-chat-completions',
    provider: 'loopback',
    baseURL: 'http://127.0.0.1:12345/v1',
    model: 'fixture-model',
    credential: { kind: 'none' },
    capabilities: {
      tools: true,
      strictJson: true,
      temperature: false,
      reasoningEfforts: ['high'],
      reasoningSummaries: [],
    },
  };
  expect(parseModelBinding(input)).toEqual(input);
});

it('accepts explicit bounded request controls without inventing reasoning or an output mode', () => {
  const request = {
    messages: [{ role: 'user', content: 'Review this synthetic input.\nNo source export.' }],
    tools: [],
    output: { mode: 'text' },
    maxOutputTokens: 128,
    limits: { timeoutMs: 1_000, maxRequestBytes: 65_536, maxResponseBytes: 65_536 },
  };
  expect(parseModelRequest(request)).toEqual(request);
});

it.each(['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities'])(
  'requires explicit binding field %s',
  (field) => {
    const binding = fixtureBinding();
    Reflect.deleteProperty(binding, field);
    expect(() => parseModelBinding(binding)).toThrow('Model invalid-binding');
  },
);
it.each([
  'https://user:password@example.invalid/v1',
  'https://example.invalid/v1?token=fixture',
  'https://example.invalid/v1#fragment',
  'https://example.invalid/v1?',
  'https://example.invalid/v1#',
  'file:///tmp/model',
  'not a URL',
])('rejects an unsafe or ambiguous trusted endpoint %s', (baseURL) => {
  expect(() => parseModelBinding({ ...fixtureBinding(), baseURL })).toThrow('Model invalid-binding');
});
it('rejects unknown fields instead of treating input as SDK configuration', () => {
  const binding = fixtureBinding();
  Reflect.set(binding, 'apiKey', 'fixture-secret');
  expect(() => parseModelBinding(binding)).toThrow('Model invalid-binding');
  const request = fixtureRequest();
  Reflect.set(request, 'baseURL', 'https://example.invalid');
  expect(() => parseModelRequest(request)).toThrow('Model invalid-request');
});
it.each(['messages', 'tools', 'output', 'maxOutputTokens', 'limits'])('requires explicit request field %s', (field) => {
  const request = fixtureRequest();
  Reflect.deleteProperty(request, field);
  expect(() => parseModelRequest(request)).toThrow('Model invalid-request');
});
it.each([0, -1, 1.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
  'rejects an invalid or unrepresentable timeout %s',
  (timeoutMs) => {
    const request = fixtureRequest();
    expect(() => parseModelRequest({ ...request, limits: { ...request.limits, timeoutMs } })).toThrow(
      'Model invalid-request',
    );
  },
);
it('rejects request bytes above the caller allowance', () => {
  const request = fixtureRequest();
  expect(() => parseModelRequest({ ...request, limits: { ...request.limits, maxRequestBytes: 32 } })).toThrow(
    'Model invalid-request',
  );
});
it('rejects selected credentials placed in binding metadata or endpoint paths', () => {
  const secret = 'fixture-selected-secret';
  for (const input of [
    { ...fixtureBinding(), id: secret },
    { ...fixtureBinding(), baseURL: `http://127.0.0.1:12345/${encodeURIComponent(secret)}` },
  ])
    expect(() => parseModelBinding({ ...input, credential: { kind: 'api-key', value: secret } })).toThrow(
      'Model invalid-binding',
    );
});

it('requires object-valued tool parameters rather than sending an invalid native function definition', () => {
  expect(() =>
    parseModelRequest({
      ...fixtureRequest(),
      tools: [{ name: 'lookup', description: '', parameters: { type: 'string' } }],
    }),
  ).toThrow('Model invalid-request');
});

it('rejects executable array overrides without invoking them during JSON validation', () => {
  let executed = false;
  const request = fixtureRequest();
  Reflect.set(request.messages, 'map', () => {
    executed = true;
    return [];
  });
  expect(() => parseModelRequest(request)).toThrow('Model invalid-request');
  expect(executed).toBe(false);
  const binding = fixtureBinding();
  Reflect.set(binding.capabilities.reasoningEfforts, 'map', () => {
    executed = true;
    return [];
  });
  expect(() => parseModelBinding(binding)).toThrow('Model invalid-binding');
  expect(executed).toBe(false);
});

it('rejects duplicate tools, invalid reasoning controls and non-JSON request data', () => {
  const request = fixtureRequest();
  const tool = { name: 'lookup', description: '', parameters: { type: 'object' } };
  expect(() => parseModelRequest({ ...request, tools: [tool, tool] })).toThrow('Model invalid-request');
  expect(() => parseModelRequest({ ...request, reasoning: { effort: 'guess' } })).toThrow('Model invalid-request');
  expect(() => parseModelRequest({ ...request, temperature: Number.NaN })).toThrow('Model invalid-request');
  Reflect.set(request, 'extra', () => 'must not execute');
  expect(() => parseModelRequest(request)).toThrow('Model invalid-request');
});
