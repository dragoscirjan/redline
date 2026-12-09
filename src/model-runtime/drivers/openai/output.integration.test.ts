import { Effect } from 'effect';
import { afterEach, expect, it } from 'vitest';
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
const schema = {
  type: 'object',
  properties: { ok: { type: 'boolean' } },
  required: ['ok'],
  additionalProperties: false,
};

it.each(['chat', 'responses'] as const)(
  'preserves %s tool schema diagnostics when recovery is too large',
  async (api) => {
    const args = JSON.stringify({ ok: 'x'.repeat(8192) });
    const reply =
      api === 'chat'
        ? {
            ...chatReply(),
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [{ type: 'function', id: 'call-fixture', function: { name: 'lookup', arguments: args } }],
                },
              },
            ],
          }
        : {
            ...responsesReply(),
            output: [{ type: 'function_call', call_id: 'call-fixture', name: 'lookup', arguments: args }],
          };
    const server = await wire(api, (_request, response) => response.end(JSON.stringify(reply)));
    const request = fixtureRequest();
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(
          fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          {
            ...request,
            tools: [{ name: 'lookup', description: '', parameters: schema }],
            limits: { ...request.limits, maxRequestBytes: 4096, maxResponseBytes: 65536 },
          },
        ),
      ),
    );
    expect(error).toMatchObject({ code: 'output-schema', rejection: { keyword: 'type' } });
    expect(error instanceof Error && 'recovery' in error ? (error.recovery as () => unknown)() : null).toBeUndefined();
  },
);
it('identifies missing required fields without disclosing validation data', async () => {
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply('{}'))));
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...fixtureRequest(),
        output: { mode: 'portable-json', name: 'answer', schema },
      }),
    ),
  );
  expect(error).toMatchObject({
    code: 'output-schema',
    rejection: {
      subcode: 'json-schema',
      path: '',
      schemaPath: '#/required',
      keyword: 'required',
      missingProperty: 'ok',
    },
  });
  expect(JSON.stringify(error)).not.toContain('"message":');
});

it('retains a bounded list of missing fields for one corrective continuation', async () => {
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply('{}'))));
  const properties = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [`field${index}`, { type: 'string' }]),
  );
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...fixtureRequest(),
        output: {
          mode: 'portable-json',
          name: 'answer',
          schema: { type: 'object', properties, required: Object.keys(properties) },
        },
      }),
    ),
  );
  expect(error).toHaveProperty(
    'rejections',
    expect.arrayContaining([
      expect.objectContaining({ missingProperty: 'field0' }),
      expect.objectContaining({ missingProperty: 'field7' }),
    ]),
  );
  expect(Reflect.get(error, 'rejections')).toHaveLength(8);
  expect(JSON.stringify(error)).not.toContain('continuation');
});

it.each(['chat', 'responses'] as const)(
  'retains %s schema rules and paths without model-controlled keys or values',
  async (api) => {
    let answer = '{"rows":[{"ok":"private value"}]}';
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(answer) : responsesReply(answer))),
    );
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const request = {
      ...fixtureRequest(),
      output: {
        mode: 'portable-json' as const,
        name: 'answer',
        schema: {
          type: 'object',
          properties: {
            rows: { type: 'array', items: schema },
            labels: { type: 'object', additionalProperties: { type: 'boolean' } },
          },
          additionalProperties: false,
        },
      },
    };
    for (const [content, rejection] of [
      [
        answer,
        {
          subcode: 'json-schema',
          path: '/rows/0/ok',
          schemaPath: '#/properties/rows/items/properties/ok/type',
          keyword: 'type',
        },
      ],
      [
        '{"rows":[{}]}',
        {
          subcode: 'json-schema',
          path: '/rows/0',
          schemaPath: '#/properties/rows/items/required',
          keyword: 'required',
        },
      ],
      [
        '{"rows":[{"ok":true,"private-key":"private value"}]}',
        {
          subcode: 'json-schema',
          path: '/rows/0',
          schemaPath: '#/properties/rows/items/additionalProperties',
          keyword: 'additionalProperties',
        },
      ],
      [
        '{"labels":{"private-key":"private value"}}',
        {
          subcode: 'json-schema',
          path: '/labels/*',
          schemaPath: '#/properties/labels/additionalProperties/type',
          keyword: 'type',
        },
      ],
      ['```json\n{}\n```', { subcode: 'json-syntax' }],
    ] as const) {
      answer = content;
      const error = await Effect.runPromise(Effect.flip(driver.generate(binding, request)));
      expect(error).toMatchObject({ code: 'output-schema', rejection, usage: { outputTokens: expect.any(Number) } });
      expect(JSON.stringify(error)).not.toContain('private-key');
      expect(JSON.stringify(error)).not.toContain('private value');
    }
  },
);

it.each(['chat', 'responses'] as const)(
  'locates invalid %s decoded tool arguments in the native response',
  async (api) => {
    const server = await wire(api, (_input, response) =>
      response.end(
        JSON.stringify(
          api === 'chat'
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
                          type: 'function',
                          id: 'call',
                          function: { name: 'lookup', arguments: '{"ok":"private value"}' },
                        },
                      ],
                    },
                  },
                ],
              }
            : {
                ...responsesReply(),
                output: [
                  { type: 'function_call', call_id: 'call', name: 'lookup', arguments: '{"ok":"private value"}' },
                ],
              },
        ),
      ),
    );
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(
          fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters: schema }] },
        ),
      ),
    );
    expect(error).toMatchObject({
      code: 'output-schema',
      rejection: {
        subcode: 'json-schema',
        keyword: 'type',
        schemaPath: '#/properties/ok/type',
        path: api === 'chat' ? '/choices/0/message/tool_calls/0/function/arguments/ok' : '/output/0/arguments/ok',
      },
    });
    expect(JSON.stringify(error)).not.toContain('private value');
  },
);

it.each([
  ['flag/~', { subcode: 'json-schema', path: '/flag~1~0', schemaPath: '#/properties/flag~1~0/type', keyword: 'type' }],
  ['x'.repeat(600), { subcode: 'json-schema', keyword: 'type' }],
  ['private\nfield', { subcode: 'json-schema', schemaPath: '#/properties/private%0Afield/type', keyword: 'type' }],
] as const)(
  'bounds and escapes schema locations %# without truncating them into misleading paths',
  async (key, rejection) => {
    const server = await wire('chat', (_request, response) =>
      response.end(JSON.stringify(chatReply(JSON.stringify({ [key]: 'private value' })))),
    );
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
          ...fixtureRequest(),
          output: {
            mode: 'portable-json',
            name: 'answer',
            schema: { type: 'object', properties: { [key]: { type: 'boolean' } } },
          },
        }),
      ),
    );
    expect(error).toMatchObject({ code: 'output-schema' });
    expect(error).toHaveProperty('rejection', rejection);
    expect(JSON.stringify(error)).not.toContain('private value');
  },
);

it('keeps array offsets under nullable schemas while masking arbitrary map keys', async () => {
  const server = await wire('chat', (_request, response) =>
    response.end(JSON.stringify(chatReply('{"rows":[{"ok":3}]}'))),
  );
  const error = await Effect.runPromise(
    Effect.flip(
      new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
        ...fixtureRequest(),
        output: {
          mode: 'portable-json',
          name: 'answer',
          schema: { type: 'object', properties: { rows: { type: ['array', 'null'], items: schema } } },
        },
      }),
    ),
  );
  expect(error).toMatchObject({
    code: 'output-schema',
    rejection: { path: '/rows/0/ok', schemaPath: '#/properties/rows/items/properties/ok/type', keyword: 'type' },
  });
});

it.each(['chat', 'responses'] as const)(
  'validates %s object const and enum members by JSON value rather than prototype',
  async (api) => {
    for (const constraint of [{ const: { ok: true } }, { enum: [{ ok: true }] }]) {
      const server = await wire(api, (_input, response) =>
        response.end(JSON.stringify(api === 'chat' ? chatReply('{"ok":true}') : responsesReply('{"ok":true}'))),
      );
      const result = await Effect.runPromise(
        new OpenAiDriver().generate(
          fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          {
            ...fixtureRequest(),
            output: { mode: 'portable-json', name: 'answer', schema: { ...schema, ...constraint } },
          },
        ),
      );
      expect(result.json).toEqual({ ok: true });
      expect(server.requests).toHaveLength(1);
      const different = 'const' in constraint ? { const: { ok: false } } : { enum: [{ ok: false }] };
      const error = await Effect.runPromise(
        Effect.flip(
          new OpenAiDriver().generate(
            fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
            {
              ...fixtureRequest(),
              output: { mode: 'portable-json', name: 'answer', schema: { ...schema, ...different } },
            },
          ),
        ),
      );
      expect(error).toMatchObject({ code: 'output-schema' });
    }
  },
);

it.each(['chat', 'responses'] as const)(
  'rejects fractional %s multipleOf before dispatch and preserves integer constraints',
  async (api) => {
    let answer = '4';
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(answer) : responsesReply(answer))),
    );
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const fractional = { type: 'number', multipleOf: 0.1 };
    for (const request of [
      { ...fixtureRequest(), output: { mode: 'portable-json' as const, name: 'answer', schema: fractional } },
      {
        ...fixtureRequest(),
        tools: [{ name: 'lookup', description: '', parameters: { type: 'object', properties: { value: fractional } } }],
      },
    ])
      expect(await Effect.runPromise(Effect.flip(driver.generate(binding, request)))).toMatchObject({
        code: 'invalid-request',
      });
    expect(server.requests).toHaveLength(0);
    const request = {
      ...fixtureRequest(),
      output: { mode: 'portable-json' as const, name: 'answer', schema: { type: 'number', multipleOf: 2 } },
    };
    expect((await Effect.runPromise(driver.generate(binding, request))).json).toBe(4);
    answer = '3';
    expect(await Effect.runPromise(Effect.flip(driver.generate(binding, request)))).toMatchObject({
      code: 'output-schema',
    });
  },
);

it.each(['chat', 'responses'] as const)(
  'preflights native %s strict schemas without downgrading portable schemas',
  async (api) => {
    let answer = '{"ok":true}';
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(answer) : responsesReply(answer))),
    );
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const variants = [
      [{ type: 'object', properties: { ok: { type: 'boolean' } }, additionalProperties: false }, '{"ok":true}'],
      [{ ...schema, additionalProperties: true }, '{"ok":true}'],
      [
        {
          type: 'object',
          properties: {
            nested: {
              type: 'object',
              properties: { value: { type: 'string' } },
              required: [],
              additionalProperties: false,
            },
          },
          required: ['nested'],
          additionalProperties: false,
        },
        '{"nested":{}}',
      ],
      [
        {
          type: 'object',
          properties: { rows: { type: 'array', items: { type: 'object', properties: { ok: { type: 'boolean' } } } } },
          required: ['rows'],
          additionalProperties: false,
        },
        '{"rows":[{"ok":true}]}',
      ],
      [{ type: 'number' }, '4'],
    ] as const;
    for (const [candidate, content] of variants) {
      answer = content;
      const before = server.requests.length;
      const request = {
        ...fixtureRequest(),
        output: { mode: 'strict-json' as const, name: 'answer', schema: candidate },
      };
      expect(await Effect.runPromise(Effect.flip(driver.generate(binding, request)))).toMatchObject({
        code: 'invalid-request',
      });
      expect(server.requests).toHaveLength(before);
      const portable = await Effect.runPromise(
        driver.generate(binding, { ...request, output: { ...request.output, mode: 'portable-json' } }),
      );
      expect(portable.json).toEqual(JSON.parse(content));
    }
    answer = '{"rows":[{"value":null}]}';
    const nested = {
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: { value: { type: ['string', 'null'] } },
            required: ['value'],
            additionalProperties: false,
          },
        },
      },
      required: ['rows'],
      additionalProperties: false,
    };
    const result = await Effect.runPromise(
      driver.generate(binding, {
        ...fixtureRequest(),
        output: { mode: 'strict-json', name: 'answer', schema: nested },
      }),
    );
    expect(result.json).toEqual({ rows: [{ value: null }] });
  },
);

it.each(['chat', 'responses'] as const)(
  'rejects an empty completed %s envelope rather than reporting an answer',
  async (api) => {
    const reply = api === 'chat' ? { ...chatReply(), choices: [] } : { ...responsesReply(), output: [] };
    const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(
          fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          fixtureRequest(),
        ),
      ),
    );
    expect(error).toMatchObject({ code: 'invalid-response' });
  },
);

it.each([
  ['chat', 'strict-json'],
  ['responses', 'strict-json'],
  ['chat', 'portable-json'],
  ['responses', 'portable-json'],
] as const)('rejects malformed or schema-invalid %s %s output without repair', async (api, mode) => {
  for (const content of ['{"ok":"wrong"}', '{"ok":true,"extra":1}', '```json\n{"ok":true}\n```', '{']) {
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(content) : responsesReply(content))),
    );
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(
          fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          { ...fixtureRequest(), output: { mode, name: 'answer', schema } },
        ),
      ),
    );
    expect(error).toMatchObject({ code: 'output-schema' });
    expect(server.requests).toHaveLength(1);
  }
});

it.each(['chat', 'responses'] as const)(
  'does not turn a %s refusal or incomplete result into a successful answer',
  async (api) => {
    const variants =
      api === 'chat'
        ? [
            {
              ...chatReply(),
              choices: [
                { message: { role: 'assistant', content: null, refusal: 'Synthetic refusal.' }, finish_reason: 'stop' },
              ],
            },
            { ...chatReply(), choices: [{ message: { role: 'assistant', content: '{' }, finish_reason: 'length' }] },
          ]
        : [
            {
              ...responsesReply(),
              output: [
                {
                  type: 'message',
                  id: 'msg',
                  role: 'assistant',
                  status: 'completed',
                  content: [{ type: 'refusal', refusal: 'Synthetic refusal.' }],
                },
              ],
            },
            { ...responsesReply(), status: 'incomplete' },
          ];
    for (const [index, reply] of variants.entries()) {
      const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
      const error = await Effect.runPromise(
        Effect.flip(
          new OpenAiDriver().generate(
            fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
            fixtureRequest(),
          ),
        ),
      );
      expect(error).toMatchObject({
        code: index === 0 ? 'refusal' : 'incomplete',
        usage: { inputTokens: api === 'chat' ? 11 : 13, outputTokens: api === 'chat' ? 7 : 9 },
        nativeFinish: api === 'chat' ? (index === 0 ? 'stop' : 'length') : index === 0 ? 'completed' : 'incomplete',
      });
      expect(server.requests).toHaveLength(1);
    }
  },
);

it.each(['chat', 'responses'] as const)('keeps omitted %s usage unknown instead of estimating tokens', async (api) => {
  const reply = api === 'chat' ? chatReply() : responsesReply();
  Reflect.deleteProperty(reply, 'usage');
  const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
  const result = await Effect.runPromise(
    new OpenAiDriver().generate(
      fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
      fixtureRequest(),
    ),
  );
  expect(result.usage).toEqual({
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    cachedInputTokens: null,
    reasoningTokens: null,
  });
});

it.each([
  ['failed', null, 'provider'],
  ['completed', { code: 'server_error', message: 'synthetic failure' }, 'provider'],
  ['unknown-status', null, 'invalid-response'],
] as const)(
  'does not accept native Responses status %s with a provider error or unknown outcome',
  async (status, error, code) => {
    const server = await wire('responses', (_input, response) =>
      response.end(JSON.stringify({ ...responsesReply(), status, error })),
    );
    const failure = await Effect.runPromise(
      Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL, 'openai-responses'), fixtureRequest())),
    );
    expect(failure).toMatchObject({ code, usage: { inputTokens: 13, outputTokens: 9 } });
  },
);

it.each(['chat', 'responses'] as const)(
  'keeps generated %s portable instructions out of replayed history',
  async (api) => {
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply('{"ok":true}') : responsesReply('{"ok":true}'))),
    );
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const request = {
      ...fixtureRequest(),
      messages: [{ role: 'system' as const, content: 'Caller policy.' }, ...fixtureRequest().messages],
      output: { mode: 'portable-json' as const, name: 'answer', schema },
    };
    const first = await Effect.runPromise(driver.generate(binding, request));
    const second = await Effect.runPromise(driver.generate(binding, { ...request, continuation: first.continuation }));
    await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), continuation: second.continuation }));
    const frames = server.requests.map((value) => value.body[api === 'chat' ? 'messages' : 'input']);
    expect(
      frames.map((frame) =>
        Array.isArray(frame)
          ? frame.filter(
              (item) =>
                item.role === 'system' &&
                typeof item.content === 'string' &&
                item.content.includes('matching this schema'),
            ).length
          : null,
      ),
    ).toEqual([1, 1, 0]);
    for (const frame of frames)
      expect(frame).toEqual(expect.arrayContaining([{ role: 'system', content: 'Caller policy.' }]));
  },
);

it('keeps portable Chat tool results adjacent to their assistant call batch', async () => {
  const server = await wire('chat', (input, response) => {
    const messages = input.body.messages;
    const completed = Array.isArray(messages) && messages.some((message) => message.role === 'tool');
    const reply = completed
      ? chatReply('{"ok":true}')
      : {
          ...chatReply(),
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [{ id: 'call', type: 'function', function: { name: 'lookup', arguments: '{"ok":true}' } }],
              },
              finish_reason: 'tool_calls',
            },
          ],
        };
    response.end(JSON.stringify(reply));
  });
  const binding = fixtureBinding(server.baseURL);
  const driver = new OpenAiDriver();
  const request = {
    ...fixtureRequest(),
    tools: [{ name: 'lookup', description: '', parameters: schema }],
    output: { mode: 'portable-json' as const, name: 'answer', schema },
  };
  const first = await Effect.runPromise(driver.generate(binding, request));
  const second = await Effect.runPromise(
    driver.generate(binding, {
      ...request,
      continuation: first.continuation,
      messages: [{ role: 'tool', callId: 'call', content: '{"ok":true}' }],
    }),
  );
  expect(second.json).toEqual({ ok: true });
  const messages = server.requests[1]?.body.messages;
  expect(Array.isArray(messages)).toBe(true);
  const batch = Array.isArray(messages) ? messages : [];
  const assistant = batch.findIndex((message) => Array.isArray(message.tool_calls));
  expect(assistant).toBeGreaterThanOrEqual(0);
  expect(batch[assistant + 1]).toEqual({ role: 'tool', tool_call_id: 'call', content: '{"ok":true}' });
  expect(batch.filter((message) => message.role === 'system')).toHaveLength(1);
});

it.each(['strict-json', 'portable-json'] as const)(
  'uses the Responses final answer rather than commentary for %s',
  async (mode) => {
    const reply = responsesReply('{"ok":true}');
    const message = reply.output[0];
    if (message === undefined) throw new Error('Missing fixture message');
    const output = [
      {
        ...message,
        id: 'commentary',
        phase: 'commentary',
        content: [{ type: 'output_text', text: 'Checking.', annotations: [] }],
      },
      { ...message, id: 'final', phase: 'final_answer' },
    ];
    const server = await wire('responses', (_input, response) => response.end(JSON.stringify({ ...reply, output })));
    const driver = new OpenAiDriver();
    const binding = fixtureBinding(server.baseURL, 'openai-responses');
    const request = { ...fixtureRequest(), output: { mode, name: 'answer', schema } };
    const first = await Effect.runPromise(driver.generate(binding, request));
    expect(first).toMatchObject({ text: '{"ok":true}', json: { ok: true } });
    await Effect.runPromise(driver.generate(binding, { ...request, continuation: first.continuation }));
    expect(server.requests[1]?.body.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ phase: 'commentary', id: 'commentary' }),
        expect.objectContaining({ phase: 'final_answer', id: 'final' }),
      ]),
    );
  },
);

it('preserves native Responses assistant phase during stateless continuation', async () => {
  const reply = responsesReply();
  const message = reply.output[0];
  if (message === undefined) throw new Error('Missing fixture message');
  Reflect.set(message, 'phase', 'final_answer');
  const server = await wire('responses', (_input, response) => response.end(JSON.stringify(reply)));
  const binding = fixtureBinding(server.baseURL, 'openai-responses');
  const driver = new OpenAiDriver();
  const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), continuation: first.continuation }));
  expect(server.requests[1]?.body.input).toEqual(
    expect.arrayContaining([expect.objectContaining({ type: 'message', phase: 'final_answer' })]),
  );
});

it('rejects an object-valued stored Responses role as invalid input without coercing it', async () => {
  const server = await wire('responses');
  const binding = fixtureBinding(server.baseURL, 'openai-responses');
  const driver = new OpenAiDriver();
  const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  const continuation = { ...first.continuation, state: JSON.stringify([{ role: {}, content: 'Synthetic input.' }]) };
  expect(
    await Effect.runPromise(Effect.flip(driver.generate(binding, { ...fixtureRequest(), continuation }))),
  ).toMatchObject({ code: 'invalid-request' });
  expect(server.requests).toHaveLength(1);
});

it.each(['chat', 'responses'] as const)('reserves one %s continuation item before dispatch', async (api) => {
  const server = await wire(api);
  const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const driver = new OpenAiDriver();
  const messages = Array.from({ length: 256 }, () => ({ role: 'user' as const, content: 'x' }));
  expect(
    await Effect.runPromise(Effect.flip(driver.generate(binding, { ...fixtureRequest(), messages }))),
  ).toMatchObject({ code: 'invalid-request' });
  expect(server.requests).toHaveLength(0);
  expect(
    (await Effect.runPromise(driver.generate(binding, { ...fixtureRequest(), messages: messages.slice(1) }))).text,
  ).toBe('Synthetic answer.');
  expect(server.requests).toHaveLength(1);
});

it.each(['chat', 'responses'] as const)('rejects %s continuation from another binding before dispatch', async (api) => {
  const server = await wire(api);
  const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
  const driver = new OpenAiDriver();
  const first = await Effect.runPromise(driver.generate(binding, fixtureRequest()));
  const error = await Effect.runPromise(
    Effect.flip(
      driver.generate({ ...binding, id: 'another-binding' }, { ...fixtureRequest(), continuation: first.continuation }),
    ),
  );
  expect(error).toMatchObject({ code: 'invalid-request' });
  expect(server.requests).toHaveLength(1);
});

it.each(['chat', 'responses'] as const)(
  'rejects undeclared %s reasoning, tools, temperature and strict schema controls before dispatch',
  async (api) => {
    const server = await wire(api);
    const original = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const binding = {
      ...original,
      capabilities: {
        tools: false,
        strictJson: false,
        temperature: false,
        reasoningEfforts: [],
        reasoningSummaries: [],
      },
    };
    const variants = [
      { ...fixtureRequest(), reasoning: { effort: 'high' as const } },
      { ...fixtureRequest(), temperature: 0.5 },
      { ...fixtureRequest(), output: { mode: 'strict-json' as const, name: 'answer', schema } },
      { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters: schema }] },
      { ...fixtureRequest(), reasoning: { summary: 'auto' as const } },
    ];
    for (const request of variants)
      expect(await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(binding, request)))).toMatchObject({
        code: 'unsupported-control',
      });
    expect(server.requests).toHaveLength(0);
  },
);

it.each(['chat', 'responses'] as const)(
  'rejects unoffered %s tools and invalid tool argument JSON locally',
  async (api) => {
    for (const [name, args, code] of [
      ['unoffered', '{}', 'invalid-response'],
      ['lookup', '{', 'output-schema'],
      ['lookup', '{"ok":"wrong"}', 'output-schema'],
    ] as const) {
      const reply =
        api === 'chat'
          ? {
              ...chatReply(),
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ type: 'function', id: 'call-fixture', function: { name, arguments: args } }],
                  },
                },
              ],
            }
          : {
              ...responsesReply(),
              output: [{ type: 'function_call', call_id: 'call-fixture', name, arguments: args }],
            };
      const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
      const error = await Effect.runPromise(
        Effect.flip(
          new OpenAiDriver().generate(
            fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
            { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters: schema }] },
          ),
        ),
      );
      expect(error).toMatchObject({ code });
      expect(server.requests).toHaveLength(1);
    }
  },
);

it.each(['id', 'model'])('rejects an empty provider %s instead of fabricating response provenance', async (field) => {
  const reply = chatReply();
  Reflect.set(reply, field, '');
  const server = await wire('chat', (_input, response) => response.end(JSON.stringify(reply)));
  const error = await Effect.runPromise(
    Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL), fixtureRequest())),
  );
  expect(error).toMatchObject({ code: 'invalid-response' });
});

it('retains the post-response item guard for unexpectedly larger native output', async () => {
  const reply = responsesReply();
  const server = await wire('responses', (_input, response) =>
    response.end(
      JSON.stringify({
        ...reply,
        output: [...reply.output, ...reply.output.map((item) => ({ ...item, id: 'second-message' }))],
      }),
    ),
  );
  const request = {
    ...fixtureRequest(),
    messages: Array.from({ length: 255 }, () => ({ role: 'user' as const, content: 'fixture' })),
  };
  const error = await Effect.runPromise(
    Effect.flip(new OpenAiDriver().generate(fixtureBinding(server.baseURL, 'openai-responses'), request)),
  );
  expect(error).toMatchObject({ code: 'invalid-response', usage: { inputTokens: 13, outputTokens: 9 } });
  expect(server.requests).toHaveLength(1);
});

it.each(['chat', 'responses'] as const)(
  'budgets the escaped %s continuation in a complete neutral follow-up envelope',
  async (api) => {
    const content = '"'.repeat(600);
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(content) : responsesReply(content))),
    );
    const binding = fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses');
    const driver = new OpenAiDriver();
    const request = fixtureRequest();
    const first = await Effect.runPromise(driver.generate(binding, request));
    const stateOnly = Buffer.byteLength(JSON.stringify(first.continuation));
    const tight = { ...request, limits: { ...request.limits, maxRequestBytes: stateOnly + 1 } };
    expect(await Effect.runPromise(Effect.flip(driver.generate(binding, tight)))).toMatchObject({
      code: 'invalid-response',
      usage: { inputTokens: api === 'chat' ? 11 : 13, outputTokens: api === 'chat' ? 7 : 9 },
    });
    const next = await Effect.runPromise(
      driver.generate(binding, {
        ...request,
        continuation: first.continuation,
        messages: [{ role: 'user', content: '' }],
      }),
    );
    expect(next.text).toBe(content);
    expect(server.requests).toHaveLength(3);
  },
);

it('rejects remote schema references and regex validators before any request', async () => {
  const server = await wire('chat');
  for (const unsupported of [{ $ref: 'https://example.invalid/schema' }, { type: 'string', pattern: '(a+)+$' }]) {
    const error = await Effect.runPromise(
      Effect.flip(
        new OpenAiDriver().generate(fixtureBinding(server.baseURL), {
          ...fixtureRequest(),
          output: { mode: 'portable-json', name: 'answer', schema: unsupported },
        }),
      ),
    );
    expect(error).toMatchObject({ code: 'invalid-request' });
  }
  expect(server.requests).toHaveLength(0);
});
