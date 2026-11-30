import { Effect } from 'effect';
import { afterEach, expect, it } from 'vitest';
import { fixtureBinding, fixtureRequest } from '../../model.fixture.ts';
import { OpenAiDriver } from '../openai.ts';
import { chatReply, responsesReply, wireFixture } from './wire.fixture.ts';

const releases: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of releases.splice(0).reverse()) await close(); });
async function wire(...args: Parameters<typeof wireFixture>) { const fixture = await wireFixture(...args); releases.push(fixture.close); return fixture; }
const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };

it.each(['chat', 'responses'] as const)('rejects an empty completed %s envelope rather than reporting an answer', async api => {
  const reply = api === 'chat' ? { ...chatReply(), choices: [] } : { ...responsesReply(), output: [] };
  const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
  const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(
    fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'), fixtureRequest())));
  expect(error).toMatchObject({ code: 'invalid-response' });
});

it.each([['chat', 'strict-json'], ['responses', 'strict-json'], ['chat', 'portable-json'], ['responses', 'portable-json']] as const)
  ('rejects malformed or schema-invalid %s %s output without repair', async (api, mode) => {
    for (const content of ['{"ok":"wrong"}', '{"ok":true,"extra":1}', '```json\n{"ok":true}\n```', '{']) {
      const server = await wire(api, (_input, response) => response.end(JSON.stringify(api === 'chat' ? chatReply(content) : responsesReply(content))));
      const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(
        fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        { ...fixtureRequest(), output: { mode, name: 'answer', schema } })));
      expect(error).toMatchObject({ code: 'output-schema' });
      expect(server.requests).toHaveLength(1);
    }
  });

it.each(['chat', 'responses'] as const)('does not turn a %s refusal or incomplete result into a successful answer', async api => {
  const variants = api === 'chat' ? [
    { ...chatReply(), choices: [{ message: { role: 'assistant', content: null, refusal: 'Synthetic refusal.' }, finish_reason: 'stop' }] },
    { ...chatReply(), choices: [{ message: { role: 'assistant', content: '{' }, finish_reason: 'length' }] },
  ] : [
    { ...responsesReply(), output: [{ type: 'message', id: 'msg', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'Synthetic refusal.' }] }] },
    { ...responsesReply(), status: 'incomplete' },
  ];
  for (const [index, reply] of variants.entries()) {
    const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
    const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(
      fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'), fixtureRequest())));
    expect(error).toMatchObject({ code: index === 0 ? 'refusal' : 'incomplete',
      usage: { inputTokens: api === 'chat' ? 11 : 13, outputTokens: api === 'chat' ? 7 : 9 },
      nativeFinish: api === 'chat' ? index === 0 ? 'stop' : 'length' : index === 0 ? 'completed' : 'incomplete' });
    expect(server.requests).toHaveLength(1);
  }
});

it.each(['chat', 'responses'] as const)('keeps omitted %s usage unknown instead of estimating tokens', async api => {
  const reply = api === 'chat' ? chatReply() : responsesReply(); Reflect.deleteProperty(reply, 'usage');
  const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
  const result = await Effect.runPromise(new OpenAiDriver().generate(
    fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'), fixtureRequest()));
  expect(result.usage).toEqual({ inputTokens: null, outputTokens: null, totalTokens: null, cachedInputTokens: null, reasoningTokens: null });
});

it.each([
  ['failed', null, 'provider'], ['completed', { code: 'server_error', message: 'synthetic failure' }, 'provider'],
  ['unknown-status', null, 'invalid-response'],
] as const)('does not accept native Responses status %s with a provider error or unknown outcome', async (status, error, code) => {
  const server = await wire('responses', (_input, response) => response.end(JSON.stringify({ ...responsesReply(), status, error })));
  const failure = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL, 'openai-responses'), fixtureRequest())));
  expect(failure).toMatchObject({ code, usage: { inputTokens: 13, outputTokens: 9 } });
});

it('preserves native Responses assistant phase during stateless continuation', async () => {
  const reply = responsesReply(); const message = reply.output[0];
  if (message === undefined) throw new Error('Missing fixture message');
  Reflect.set(message, 'phase', 'final_answer');
  const server = await wire('responses', (_input, response) => response.end(JSON.stringify(reply)));
  const binding = fixtureBinding(server.baseURL, 'openai-responses'); const driver = new OpenAiDriver();
  const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), continuation: first.continuation }));
  expect(server.requests[1]?.body.input).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'message', phase: 'final_answer' })]));
});

it.each(['chat', 'responses'] as const)('rejects %s continuation from another binding before dispatch', async api => {
  const server = await wire(api); const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const driver = new OpenAiDriver(); const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  const error = await Effect.runPromise(Effect.flip(driver.generate({ ...binding, id: 'another-binding' }, { ...fixtureRequest(), continuation: first.continuation })));
  expect(error).toMatchObject({ code: 'invalid-request' });
  expect(server.requests).toHaveLength(1);
});

it.each(['chat', 'responses'] as const)('rejects undeclared %s reasoning, tools, temperature and strict schema controls before dispatch', async api => {
  const server = await wire(api); const original = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const binding = { ...original, capabilities: { tools: false, strictJson: false, temperature: false, reasoningEfforts: [], reasoningSummaries: [] } };
  const variants = [
    { ...fixtureRequest(), reasoning: { effort: 'high' as const } },
    { ...fixtureRequest(), temperature: 0.5 },
    { ...fixtureRequest(), output: { mode: 'strict-json' as const, name: 'answer', schema } },
    { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters: schema }] },
    { ...fixtureRequest(), reasoning: { summary: 'auto' as const } },
  ];
  for (const request of variants) expect(await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(binding, request)))).toMatchObject({ code: 'unsupported-control' });
  expect(server.requests).toHaveLength(0);
});

it.each(['chat', 'responses'] as const)('rejects unoffered %s tools and invalid tool argument JSON locally', async api => {
  for (const [name, args, code] of [['unoffered', '{}', 'invalid-response'], ['lookup', '{', 'output-schema'],
    ['lookup', '{"ok":"wrong"}', 'output-schema']] as const) {
    const reply = api === 'chat' ? { ...chatReply(), choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
      tool_calls: [{ type: 'function', id: 'call-fixture', function: { name, arguments: args } }] } }] }
      : { ...responsesReply(), output: [{ type: 'function_call', call_id: 'call-fixture', name, arguments: args }] };
    const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
    const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(
      fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
      { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters: schema }] })));
    expect(error).toMatchObject({ code });
    expect(server.requests).toHaveLength(1);
  }
});

it.each(['id', 'model'])('rejects an empty provider %s instead of fabricating response provenance', async field => {
  const reply = chatReply(); Reflect.set(reply, field, '');
  const server = await wire('chat', (_input, response) => response.end(JSON.stringify(reply)));
  const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL), fixtureRequest())));
  expect(error).toMatchObject({ code: 'invalid-response' });
});

it('does not return native continuation state that exceeds its item bound', async () => {
  const server = await wire('chat');
  const request = { ...fixtureRequest(), messages: Array.from({ length: 256 }, () => ({ role: 'user' as const, content: 'fixture' })) };
  const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL), request)));
  expect(error).toMatchObject({ code: 'invalid-response' });
});

it('rejects remote schema references and regex validators before any request', async () => {
  const server = await wire('chat');
  for (const unsupported of [{ $ref: 'https://example.invalid/schema' }, { type: 'string', pattern: '(a+)+$' }]) {
    const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL),
      { ...fixtureRequest(), output: { mode: 'portable-json', name: 'answer', schema: unsupported } })));
    expect(error).toMatchObject({ code: 'invalid-request' });
  }
  expect(server.requests).toHaveLength(0);
});
