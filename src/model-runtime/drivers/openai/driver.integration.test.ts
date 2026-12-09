import { Effect } from 'effect';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureBinding, fixtureRequest } from '../../model.fixture.ts';
import { OpenAiDriver } from '../openai.ts';
import { chatReply, responsesReply, wireFixture } from './wire.fixture.ts';

const releases: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of releases.splice(0).reverse()) await close();
});
async function wire(...args: Parameters<typeof wireFixture>) {
  const fixture = await wireFixture(...args);
  releases.push(fixture.close);
  return fixture;
}

it.each(['chat', 'responses'] as const)(
  'honors a configured %s timeout beyond the native timer range without wrapping',
  async (api) => {
    let signalEntered!: () => void;
    let respond!: () => void;
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    // Network boundary double: native HTTP idle timeouts are not the Redline deadline under test.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            respond = () =>
              resolve(
                new Response(
                  JSON.stringify(api === 'chat' ? chatReply('{"ok":true}') : responsesReply('{"ok":true}')),
                  {
                    headers: { 'content-type': 'application/json' },
                  },
                ),
              );
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), {
              once: true,
            });
            signalEntered();
          }),
      ),
    );
    const request = fixtureRequest();
    const controller = new AbortController();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const pending = Effect.runPromise(
      new OpenAiDriver().generate(
        fixtureBinding(undefined, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        {
          ...request,
          output: {
            mode: 'portable-json',
            name: 'long',
            schema: {
              type: 'object',
              properties: { ok: { type: 'boolean' } },
              required: ['ok'],
              additionalProperties: false,
            },
          },
          limits: { ...request.limits, timeoutMs: 2_147_543_648 },
        },
      ),
      { signal: controller.signal },
    );
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    try {
      await Promise.race([
        entered,
        pending.then(() => {
          throw new Error('Request ended before dispatch');
        }),
      ]);
      await vi.advanceTimersByTimeAsync(2_147_483_647);
      expect(settled).toBe(false);
      respond();
      expect(await pending).toMatchObject({ finish: 'stop', json: { ok: true } });
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);

it.each(['chat', 'responses'] as const)(
  'honors larger configured %s byte budgets through native history and replay',
  async (api) => {
    const large = 'x'.repeat(4_194_305);
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify(api === 'chat' ? chatReply(large) : responsesReply(large)), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetch);
    try {
      const request = fixtureRequest();
      const selected = fixtureBinding(undefined, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
      const first = await Effect.runPromise(
        new OpenAiDriver().generate(selected, {
          ...request,
          messages: [{ role: 'user', content: large }],
          limits: { ...request.limits, maxRequestBytes: 16_777_216, maxResponseBytes: 8_388_608 },
        }),
      );
      expect(first.text).toHaveLength(4_194_305);
      expect(first.continuation.state.length).toBeGreaterThan(4_194_304);
      const second = await Effect.runPromise(
        new OpenAiDriver().generate(selected, {
          ...request,
          messages: [{ role: 'user', content: 'Continue.' }],
          continuation: first.continuation,
          limits: { ...request.limits, maxRequestBytes: 16_777_216, maxResponseBytes: 8_388_608 },
        }),
      );
      expect(second.text).toHaveLength(4_194_305);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it('accepts bounded OpenRouter tool-call index metadata without replaying it or changing call routing', async () => {
  const server = await wire('chat', (_request, response) =>
    response.end(
      JSON.stringify(
        server.requests.length === 1
          ? {
              ...chatReply(),
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        index: 0,
                        id: 'indexed-call',
                        type: 'function',
                        function: { name: 'capture_read_diff', arguments: '{"fileId":"000001"}' },
                      },
                    ],
                  },
                },
              ],
            }
          : chatReply('{"ok":true}'),
      ),
    ),
  );
  const base = fixtureBinding(server.baseURL);
  const binding = { ...base, capabilities: { ...base.capabilities, jsonObject: true } };
  const request = {
    ...fixtureRequest(),
    reasoning: { effort: 'high' as const },
    output: {
      mode: 'json-object' as const,
      name: 'answer',
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
        additionalProperties: false,
      },
    },
    tools: [
      {
        name: 'capture_read_diff',
        description: 'Synthetic captured diff',
        parameters: {
          type: 'object',
          properties: { fileId: { type: 'string', minLength: 6, maxLength: 6 } },
          required: ['fileId'],
          additionalProperties: false,
        },
      },
    ],
  };
  const driver = new OpenAiDriver();
  const first = await Effect.runPromise(driver.generate(binding, request));
  expect(first.toolCalls).toEqual([{ id: 'indexed-call', name: 'capture_read_diff', arguments: { fileId: '000001' } }]);
  expect(first.finish).toBe('tool-calls');
  const second = await Effect.runPromise(
    driver.generate(binding, {
      ...request,
      continuation: first.continuation,
      messages: [{ role: 'tool', callId: 'indexed-call', content: '{"ok":true}' }],
    }),
  );
  expect(second.json).toEqual({ ok: true });
  expect(server.requests[0]!.body).toMatchObject({
    reasoning_effort: 'high',
    response_format: { type: 'json_object' },
  });
  const history = server.requests[1]!.body.messages as { role: string; tool_calls?: unknown[] }[];
  const assistant = history.find((message) => message.role === 'assistant');
  expect(assistant?.tool_calls?.[0]).not.toHaveProperty('index');
  expect(assistant?.tool_calls?.[0]).toHaveProperty('id', 'indexed-call');
});

it.each([-1, 0.5, 256, '0', null])('rejects invalid tool-call index metadata %j', async (index) => {
  const server = await wire('chat', (_request, response) =>
    response.end(
      JSON.stringify({
        ...chatReply(),
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                { index, id: 'indexed-call', type: 'function', function: { name: 'lookup', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
    ),
  );
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...fixtureRequest(),
        tools: [{ name: 'lookup', description: '', parameters: { type: 'object' } }],
      }),
    ),
  );
  expect(error).toMatchObject({
    code: 'invalid-response',
    rejection: { path: '/choices/0/message/tool_calls/0/index' },
  });
});

it('still rejects unknown native tool-call fields alongside a valid index', async () => {
  const server = await wire('chat', (_request, response) =>
    response.end(
      JSON.stringify({
        ...chatReply(),
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  index: 0,
                  id: 'indexed-call',
                  type: 'function',
                  private_metadata: 'private value',
                  function: { name: 'lookup', arguments: '{}' },
                },
              ],
            },
          },
        ],
      }),
    ),
  );
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...fixtureRequest(),
        tools: [{ name: 'lookup', description: '', parameters: { type: 'object' } }],
      }),
    ),
  );
  expect(error).toMatchObject({
    code: 'invalid-response',
    rejection: { subcode: 'native-unexpected-field', path: '/choices/0/message/tool_calls/0' },
  });
  expect(JSON.stringify(error)).not.toContain('private_metadata');
  expect(JSON.stringify(error)).not.toContain('private value');
});

it('uses the real SDK native Chat endpoint and returns normalized text, usage, and finish metadata', async () => {
  const server = await wire('chat');
  const result = await Effect.runPromise(new OpenAiDriver().generate(fixtureBinding(server.baseURL), fixtureRequest()));
  expect(result).toMatchObject({
    bindingId: 'review',
    id: 'chat-fixture',
    model: 'fixture-model',
    text: 'Synthetic answer.',
    toolCalls: [],
    finish: 'stop',
    nativeFinish: 'stop',
    usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18, cachedInputTokens: null, reasoningTokens: null },
  });
  expect(server.requests[0]?.body).toEqual({
    model: 'fixture-model',
    messages: [{ role: 'user', content: 'Synthetic review input.' }],
    max_completion_tokens: 128,
    stream: false,
    store: false,
  });
  expect(server.requests[0]?.headers.authorization).toBeUndefined();
});

it.each([
  { reasoning: null },
  { reasoning_details: null },
  { reasoning_details: [] },
  { reasoning: 'Synthetic reasoning.' },
  { reasoning_content: 'Synthetic alias reasoning.' },
  {
    reasoning_details: [{ type: 'reasoning.text', text: 'Synthetic text.', signature: null, id: null, format: null }],
  },
])('preserves accepted Chat reasoning fields on native continuation: %j', async (metadata) => {
  const server = await wire('chat', (_request, response) => {
    const reply = chatReply();
    response.end(
      JSON.stringify({
        ...reply,
        choices: [{ ...reply.choices[0], message: { ...reply.choices[0]!.message, ...metadata } }],
      }),
    );
  });
  const driver = new OpenAiDriver();
  const binding = fixtureBinding(server.baseURL);
  const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), continuation: first.continuation }));
  expect(server.requests[1]?.body.messages).toEqual(
    expect.arrayContaining([expect.objectContaining({ role: 'assistant', ...metadata })]),
  );
});

it.each([
  { reasoning: false },
  { reasoning: 'x'.repeat(1_048_577) },
  { reasoning_details: 'not an array' },
  { reasoning_details: [null] },
  { reasoning_details: Array.from({ length: 257 }, () => ({ type: 'reasoning.text', text: 'x' })) },
  { reasoning_details: [{ type: 'reasoning.unknown', text: 'x' }] },
  { reasoning_details: [{ type: 'reasoning.summary', text: 'wrong field' }] },
  { reasoning_details: [{ type: 'reasoning.text', text: false }] },
  { reasoning_details: [{ type: 'reasoning.text', text: 'x', signature: 1 }] },
  { reasoning_details: [{ type: 'reasoning.text', text: 'x', index: -1 }] },
  { reasoning_details: [{ type: 'reasoning.text', text: 'x', format: 1 }] },
  { reasoning_details: [{ type: 'reasoning.text', text: 'x', id: {} }] },
  { reasoning_details: [{ type: 'reasoning.encrypted', data: 'x', extra: 'unsupported' }] },
  { unexpected_reasoning_field: 'unsupported' },
])('rejects malformed or unsupported Chat reasoning metadata case %#', async (metadata) => {
  const server = await wire('chat', (_request, response) => {
    const reply = chatReply();
    response.end(
      JSON.stringify({
        ...reply,
        choices: [{ ...reply.choices[0], message: { ...reply.choices[0]!.message, ...metadata } }],
      }),
    );
  });
  const request = fixtureRequest();
  await expect(
    Effect.runPromise(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...request,
        limits: { ...request.limits, maxResponseBytes: 4_194_304 },
      }),
    ),
  ).rejects.toMatchObject({ code: 'invalid-response' });
});

it('retains the native rejection rule and safe message path without echoing unknown field names', async () => {
  const server = await wire('chat', (_request, response) => {
    const reply = chatReply();
    response.end(
      JSON.stringify({
        ...reply,
        choices: [
          {
            finish_reason: 'tool_calls',
            message: { ...reply.choices[0]!.message, 'private-provider-field': 'private value' },
          },
        ],
      }),
    );
  });
  const error = await Effect.runPromise(
    Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL), fixtureRequest())),
  );
  expect(error).toMatchObject({
    code: 'invalid-response',
    nativeFinish: 'tool_calls',
    rejection: { subcode: 'native-unexpected-field', path: '/choices/0/message' },
    usage: { outputTokens: 7 },
  });
  expect(JSON.stringify(error)).not.toContain('private-provider-field');
  expect(JSON.stringify(error)).not.toContain('private value');
});

it.each([
  [{ role: 'assistant' }, 'native-missing-field', '/choices/0/message'],
  [{ role: 'assistant', content: 3 }, 'native-type', '/choices/0/message/content'],
  [{ role: 'assistant', content: null, tool_calls: null }, 'native-type', '/choices/0/message/tool_calls'],
  [
    { role: 'assistant', content: '', reasoning_details: [{ type: 'private-kind', text: 'private value' }] },
    'native-value',
    '/choices/0/message/reasoning_details/0/type',
  ],
  [
    { role: 'assistant', content: '', reasoning_details: [{ type: 'reasoning.text', text: false }] },
    'native-type',
    '/choices/0/message/reasoning_details/0/text',
  ],
  [
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call', type: 'function', function: { name: 'not-offered', arguments: '{}' } }],
    },
    'native-tool-name',
    '/choices/0/message/tool_calls/0/function/name',
  ],
  [{ role: 'assistant', content: '' }, 'native-finish', '/choices/0/finish_reason'],
])('distinguishes native Chat rejection %# without retaining response data', async (message, subcode, path) => {
  const server = await wire('chat', (_request, response) =>
    response.end(
      JSON.stringify({
        ...chatReply(),
        choices: [{ message, finish_reason: 'tool_calls' }],
      }),
    ),
  );
  const error = await Effect.runPromise(
    Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL), fixtureRequest())),
  );
  expect(error).toMatchObject({ code: 'invalid-response', nativeFinish: 'tool_calls', rejection: { subcode, path } });
  expect(JSON.stringify(error)).not.toContain('private-kind');
  expect(JSON.stringify(error)).not.toContain('private value');
});

it.each([
  [{ object: 'private-kind' }, 'native-envelope', ''],
  [{ status: 'private-status' }, 'native-finish', '/status'],
  [{ output: [{ type: 'private-kind' }] }, 'native-value', '/output/0/type'],
  [
    {
      output: [
        {
          type: 'message',
          id: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'private-kind', text: 'private value', annotations: [] }],
        },
      ],
    },
    'native-value',
    '/output/0/content/0/type',
  ],
  [{ id: '' }, 'native-value', '/id'],
] as const)('locates native Responses rejection %#', async (fields, subcode, path) => {
  const server = await wire('responses', (_request, response) =>
    response.end(JSON.stringify({ ...responsesReply(), ...fields })),
  );
  const error = await Effect.runPromise(
    Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL, 'openai-responses'), fixtureRequest())),
  );
  expect(error).toMatchObject({ code: 'invalid-response', rejection: { subcode, path } });
  expect(JSON.stringify(error)).not.toContain('private-kind');
  expect(JSON.stringify(error)).not.toContain('private value');
});

it.each(['chat', 'responses'] as const)('keeps the known %s finish reason when usage validation fails', async (api) => {
  const server = await wire(api, (_request, response) =>
    response.end(
      JSON.stringify({
        ...(api === 'chat' ? chatReply() : responsesReply()),
        usage: api === 'chat' ? { completion_tokens: -1 } : { output_tokens: -1 },
      }),
    ),
  );
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(
        fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        fixtureRequest(),
      ),
    ),
  );
  expect(error).toMatchObject({
    code: 'invalid-response',
    nativeFinish: api === 'chat' ? 'stop' : 'completed',
    usage: undefined,
    rejection: { subcode: 'native-value', path: api === 'chat' ? '/usage/completion_tokens' : '/usage/output_tokens' },
  });
});

it('uses the distinct native Responses endpoint without implicit server-side storage', async () => {
  const server = await wire('responses');
  const result = await Effect.runPromise(
    new OpenAiDriver().generate(fixtureBinding(server.baseURL, 'openai-responses'), fixtureRequest()),
  );
  expect(result).toMatchObject({
    text: 'Synthetic answer.',
    finish: 'stop',
    nativeFinish: 'completed',
    usage: { inputTokens: 13, outputTokens: 9, totalTokens: 22 },
  });
  expect(server.requests[0]?.body).toEqual({
    model: 'fixture-model',
    input: [{ role: 'user', content: 'Synthetic review input.' }],
    max_output_tokens: 128,
    stream: false,
    store: false,
    include: ['reasoning.encrypted_content'],
  });
});

it('reports declared capabilities without probing a provider or claiming verified model support', async () => {
  const binding = fixtureBinding();
  const capabilities = await Effect.runPromise(new OpenAiDriver().capabilities(binding));
  expect(capabilities).toEqual({
    ...binding.capabilities,
    driver: 'openai',
    protocol: 'openai-chat-completions',
    source: 'declared',
    streaming: false,
    continuation: true,
  });
});

it.each(['chat', 'responses'] as const)('preserves selected reasoning controls on the native %s wire', async (api) => {
  const server = await wire(api);
  const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const reasoning =
    api === 'chat' ? { effort: 'high' as const } : { effort: 'high' as const, summary: 'detailed' as const };
  await Effect.runPromise(new OpenAiDriver().generate(binding, { ...fixtureRequest(), reasoning, temperature: 0.2 }));
  expect(server.requests[0]?.body).toMatchObject(
    api === 'chat'
      ? { reasoning_effort: 'high', temperature: 0.2 }
      : { reasoning: { effort: 'high', summary: 'detailed' }, temperature: 0.2 },
  );
});

const answerSchema = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
};
async function outputTurn(api: 'chat' | 'responses', mode: 'strict-json' | 'portable-json') {
  const server = await wire(api, (_input, response) =>
    response.end(JSON.stringify(api === 'chat' ? chatReply('{"ok":true}') : responsesReply('{"ok":true}'))),
  );
  const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const result = await Effect.runPromise(
    new OpenAiDriver().generate(binding, {
      ...fixtureRequest(),
      output: { mode, name: 'answer', schema: answerSchema },
    }),
  );
  return { result, body: server.requests[0]?.body };
}

it('requests native Chat JSON-object output and validates its full local schema', async () => {
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply('{"ok":true}'))));
  const binding = fixtureBinding(server.baseURL);
  const result = await Effect.runPromise(
    new OpenAiDriver().generate(
      { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
      { ...fixtureRequest(), output: { mode: 'json-object', name: 'answer', schema: answerSchema } },
    ),
  );
  expect(result.json).toEqual({ ok: true });
  expect(server.requests[0]?.body.response_format).toEqual({ type: 'json_object' });
  expect(JSON.stringify(server.requests[0]?.body.messages)).toContain('matching this schema');
});

it.each([
  ['chat', undefined],
  ['chat', false],
  ['responses', true],
] as const)('rejects undeclared or unsupported JSON-object mode for %s / %s before dispatch', async (api, declared) => {
  const server = await wire(api);
  const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  await expect(
    Effect.runPromise(
      new OpenAiDriver().generate(
        {
          ...binding,
          capabilities: { ...binding.capabilities, ...(declared === undefined ? {} : { jsonObject: declared }) },
        },
        { ...fixtureRequest(), output: { mode: 'json-object', name: 'answer', schema: answerSchema } },
      ),
    ),
  ).rejects.toMatchObject({ code: 'unsupported-control' });
  expect(server.requests).toHaveLength(0);
});

it.each(['```json\n{"ok":true}\n```', '{"ok":"wrong"}', '{"ok":true,"extra":1}'])(
  'still rejects invalid native JSON-object content case %#',
  async (content) => {
    const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply(content))));
    const binding = fixtureBinding(server.baseURL);
    await expect(
      Effect.runPromise(
        new OpenAiDriver().generate(
          { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
          { ...fixtureRequest(), output: { mode: 'json-object', name: 'answer', schema: answerSchema } },
        ),
      ),
    ).rejects.toMatchObject({ code: 'output-schema' });
    expect(server.requests).toHaveLength(1);
  },
);

it('does not silently enable JSON-object output from its capability declaration', async () => {
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply('{"ok":true}'))));
  const binding = fixtureBinding(server.baseURL);
  await Effect.runPromise(
    new OpenAiDriver().generate(
      { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
      { ...fixtureRequest(), output: { mode: 'portable-json', name: 'answer', schema: answerSchema } },
    ),
  );
  expect(server.requests[0]?.body.response_format).toBeUndefined();
});

it('does not fall back after native JSON-object provider rejection', async () => {
  const server = await wire('chat', (_request, response) => {
    response.statusCode = 400;
    response.end('{"error":"synthetic rejection"}');
  });
  const binding = fixtureBinding(server.baseURL);
  await expect(
    Effect.runPromise(
      new OpenAiDriver().generate(
        { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
        { ...fixtureRequest(), output: { mode: 'json-object', name: 'answer', schema: answerSchema } },
      ),
    ),
  ).rejects.toMatchObject({ code: 'provider', status: 400 });
  expect(server.requests).toHaveLength(1);
});

it('rejects a non-object JSON-object schema before dispatch', async () => {
  const server = await wire('chat');
  const binding = fixtureBinding(server.baseURL);
  await expect(
    Effect.runPromise(
      new OpenAiDriver().generate(
        { ...binding, capabilities: { ...binding.capabilities, jsonObject: true } },
        {
          ...fixtureRequest(),
          output: { mode: 'json-object', name: 'answer', schema: { type: 'array', items: { type: 'string' } } },
        },
      ),
    ),
  ).rejects.toMatchObject({ code: 'invalid-request' });
  expect(server.requests).toHaveLength(0);
});

it.each(['chat', 'responses'] as const)('uses native %s strict JSON and validates it locally', async (api) => {
  const { result, body } = await outputTurn(api, 'strict-json');
  expect(result.json).toEqual({ ok: true });
  expect(body).toMatchObject(
    api === 'chat'
      ? {
          response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: answerSchema } },
        }
      : { text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: answerSchema } } },
  );
});

it.each(['chat', 'responses'] as const)('uses explicit %s portable JSON and validates it locally', async (api) => {
  const { result, body } = await outputTurn(api, 'portable-json');
  expect(result.json).toEqual({ ok: true });
  expect(body?.response_format).toBeUndefined();
  expect(body?.text).toBeUndefined();
  expect(JSON.stringify(body)).toContain('matching this schema');
});

const lookup = {
  name: 'lookup',
  description: 'Read synthetic data.',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
    additionalProperties: false,
  },
};
it.each(['chat', 'responses'] as const)(
  'round-trips native %s tool results and reasoning without an SDK agent loop',
  async (api) => {
    let turn = 0;
    const server = await wire(api, (_input, response) => {
      if (++turn > 1) {
        response.end(JSON.stringify(api === 'chat' ? chatReply() : responsesReply()));
        return;
      }
      response.end(
        JSON.stringify(
          api === 'chat'
            ? {
                ...chatReply(),
                choices: [
                  {
                    index: 0,
                    finish_reason: 'tool_calls',
                    message: {
                      role: 'assistant',
                      content: null,
                      reasoning_content: 'native-reasoning',
                      tool_calls: [
                        {
                          id: 'call-fixture',
                          type: 'function',
                          function: { name: 'lookup', arguments: '{"path":"file.ts"}' },
                        },
                      ],
                    },
                  },
                ],
              }
            : {
                ...responsesReply(),
                output: [
                  { type: 'reasoning', id: 'reasoning-fixture', summary: [], encrypted_content: 'encrypted-fixture' },
                  {
                    type: 'function_call',
                    id: 'function-fixture',
                    call_id: 'call-fixture',
                    name: 'lookup',
                    arguments: '{"path":"file.ts"}',
                  },
                ],
              },
        ),
      );
    });
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const first = await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), tools: [lookup] }));
    expect(first).toMatchObject({
      finish: 'tool-calls',
      toolCalls: [{ id: 'call-fixture', name: 'lookup', arguments: { path: 'file.ts' } }],
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.body.tools).toEqual(
      api === 'chat'
        ? [{ type: 'function', function: { ...lookup, strict: false } }]
        : [{ type: 'function', ...lookup, strict: false }],
    );
    const second = await Effect.runPromise(
      driver.generate(binding, {
        ...fixtureRequest(),
        tools: [lookup],
        continuation: first.continuation,
        messages: [{ role: 'tool', callId: 'call-fixture', content: '{"ok":true}' }],
      }),
    );
    expect(second.text).toBe('Synthetic answer.');
    const next = server.requests[1]?.body;
    expect(next?.previous_response_id).toBeUndefined();
    const assistant = expect.objectContaining({ role: 'assistant', reasoning_content: 'native-reasoning' });
    const expectedItems =
      api === 'chat'
        ? [assistant, { role: 'tool', tool_call_id: 'call-fixture', content: '{"ok":true}' }]
        : [
            { type: 'reasoning', id: 'reasoning-fixture', summary: [], encrypted_content: 'encrypted-fixture' },
            { type: 'function_call_output', call_id: 'call-fixture', output: '{"ok":true}' },
          ];
    expect(api === 'chat' ? next?.messages : next?.input).toEqual(expect.arrayContaining(expectedItems));
  },
);
