import { Effect } from 'effect';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureBinding, fixtureRequest } from '../../model.fixture.ts';
import { ModelFailure, type ModelRequest, type ResolvedModelBinding } from '../../types.ts';
import { OpenAiDriver } from '../openai.ts';
import { chatReply, responsesReply, wireFixture } from './wire.fixture.ts';

const releases: (() => Promise<void>)[] = [];
afterEach(async () => {
  try {
    for (const close of releases.splice(0).reverse()) await close();
  } finally {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  }
});
async function wire(...args: Parameters<typeof wireFixture>) {
  const fixture = await wireFixture(...args);
  releases.push(fixture.close);
  return fixture;
}
async function failure(binding: ResolvedModelBinding, request: ModelRequest) {
  const error = await Effect.runPromise(Effect.flip(new OpenAiDriver().generate(binding, request)));
  expect(error).toBeInstanceOf(ModelFailure);
  return error;
}

it.each([
  ['text/plain', '{}', 65536, 'transport-content-type'],
  ['application/json', 'not JSON', 65536, 'transport-json'],
  ['application/json', JSON.stringify(chatReply()), 32, 'transport-response-bytes'],
] as const)('distinguishes safe transport rejection %#', async (contentType, body, maxResponseBytes, subcode) => {
  const server = await wire('chat', (_request, response) => {
    response.setHeader('content-type', contentType);
    response.end(body);
  });
  const request = fixtureRequest();
  const error = await failure(fixtureBinding(server.baseURL), {
    ...request,
    limits: { ...request.limits, maxResponseBytes },
  });
  expect(error).toMatchObject({ code: 'invalid-response', rejection: { subcode } });
  expect(error).not.toHaveProperty('cause');
});

it('omits diagnostic metadata that happens to contain the selected credential', async () => {
  const server = await wire('chat', (_request, response) =>
    response.end(
      JSON.stringify({
        ...chatReply(),
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 3 } }],
      }),
    ),
  );
  const error = await failure(
    { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: 'native-type' } },
    fixtureRequest(),
  );
  expect(error).toMatchObject({ code: 'invalid-response', rejection: undefined });
  expect(`${error}${error.stack}${JSON.stringify(error)}`).not.toContain('native-type');
});

it('fails closed on credential text that requires quadratic escape decoding', async () => {
  const content = String.fromCharCode(92) + 'u005c'.repeat(2000);
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply(content))));
  const error = await Effect.runPromise(
    new OpenAiDriver()
      .generate(
        { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: 'unrelated-fixture-secret' } },
        fixtureRequest(),
      )
      .pipe(
        Effect.map(() => null),
        Effect.catch((failure) => Effect.succeed(failure)),
      ),
  );
  expect(error).toMatchObject({ code: 'credential-exposure' });
  expect(error instanceof ModelFailure ? error.recovery() : null).toBeUndefined();
});
it('identifies an outbound credential guard without sending the request', async () => {
  const server = await wire('chat', (_request, response) => response.end(JSON.stringify(chatReply())));
  const secret = 'fixture-outbound-secret';
  const error = await failure(
    { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: secret } },
    { ...fixtureRequest(), messages: [{ role: 'user', content: secret }] },
  );
  expect(error).toMatchObject({ code: 'credential-exposure', guardOrigin: 'request' });
  expect(server.requests).toHaveLength(0);
});
it('keeps invalid binding errors safe before a credential has been resolved', async () => {
  const invalid = fixtureBinding();
  Reflect.deleteProperty(invalid, 'credential');
  const error = await failure(invalid, fixtureRequest());
  expect(error).toMatchObject({ code: 'invalid-binding', rejection: undefined });
});

it.each(['valid', 'missing-brace', 'missing-quote', 'nested'] as const)(
  'never offers credential-bearing %s JSON data as a corrective continuation',
  async (shape) => {
    const secret = 'fixture-correction-secret';
    const encoded = Array.from(
      secret,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ).join('');
    const server = await wire('chat', (_request, response) =>
      response.end(
        JSON.stringify(
          chatReply(
            shape === 'missing-brace'
              ? `{"private":"${encoded}"`
              : shape === 'missing-quote'
                ? `{"private":"${encoded}`
                : shape === 'nested'
                  ? JSON.stringify({ nested: JSON.stringify({ private: `{"private":"${encoded}"}` }) })
                  : `{"private":"${encoded}"}`,
          ),
        ),
      ),
    );
    const error = await failure(
      { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: secret } },
      {
        ...fixtureRequest(),
        output: {
          mode: 'portable-json',
          name: 'answer',
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean' } },
            required: ['ok'],
            additionalProperties: false,
          },
        },
      },
    );
    expect(error).toMatchObject({ code: 'credential-exposure' });
    expect(error).toBeInstanceOf(ModelFailure);
    expect(error instanceof ModelFailure ? error.recovery() : null).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(secret);
  },
);

it.each(['valid', 'malformed'] as const)(
  'checks every %s argument in a rejected batch before retaining native history',
  async (shape) => {
    const secret = 'fixture-batch-secret';
    const encoded = Array.from(
      secret,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ).join('');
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
                  { type: 'function', id: 'first', function: { name: 'lookup', arguments: '{}' } },
                  {
                    type: 'function',
                    id: 'second',
                    function: {
                      name: 'lookup',
                      arguments:
                        shape === 'malformed'
                          ? `{"ok":true,"private":"${encoded}"`
                          : `{"ok":true,"private":"${encoded}"}`,
                    },
                  },
                ],
              },
            },
          ],
        }),
      ),
    );
    const error = await failure(
      { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: secret } },
      {
        ...fixtureRequest(),
        tools: [
          {
            name: 'lookup',
            description: '',
            parameters: {
              type: 'object',
              properties: { ok: { type: 'boolean' } },
              required: ['ok'],
              additionalProperties: false,
            },
          },
        ],
      },
    );
    expect(error).toMatchObject({ code: 'credential-exposure' });
    expect(error instanceof ModelFailure ? error.recovery() : null).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(secret);
  },
);

it.each(['reasoning', 'text', 'encrypted', 'signature'] as const)(
  'guards selected credentials inside OpenRouter reasoning %s',
  async (kind) => {
    const secret = 'fixture-selected-reasoning-secret';
    const metadata =
      kind === 'reasoning'
        ? { reasoning: secret }
        : {
            reasoning_details: [
              kind === 'encrypted'
                ? { type: 'reasoning.encrypted', data: secret }
                : {
                    type: 'reasoning.text',
                    text: kind === 'text' ? secret : 'safe',
                    ...(kind === 'signature' ? { signature: secret } : {}),
                  },
            ],
          };
    const server = await wire('chat', (_request, response) => {
      const reply = chatReply();
      response.end(
        JSON.stringify({
          ...reply,
          choices: [{ ...reply.choices[0], message: { ...reply.choices[0]!.message, ...metadata } }],
        }),
      );
    });
    const error = await failure(
      { ...fixtureBinding(server.baseURL), credential: { kind: 'api-key', value: secret } },
      fixtureRequest(),
    );
    expect(error).toMatchObject({ code: 'credential-exposure' });
    expect(`${error}${error.stack}${JSON.stringify(error)}`).not.toContain(secret);
  },
);

it.each(['chat', 'responses'] as const)(
  'scans deeply nested %s metadata without recursion or skipped credentials',
  async (api) => {
    const secret = 'fixture-deep-secret';
    for (const leak of [false, true]) {
      const reply = JSON.stringify(api === 'chat' ? chatReply() : responsesReply());
      const nested = '['.repeat(12_000) + JSON.stringify(leak ? secret : 'safe') + ']'.repeat(12_000);
      const server = await wire(api, (_input, response) =>
        response.end(reply.slice(0, -1) + ',"metadata":' + nested + '}'),
      );
      const binding = {
        ...fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        credential: { kind: 'api-key' as const, value: secret },
      };
      const outcome = await Effect.runPromise(
        Effect.match(new OpenAiDriver().generate(binding, fixtureRequest()), {
          onFailure: (error) => ({ code: error instanceof ModelFailure ? error.code : 'unexpected' }),
          onSuccess: (response) => ({ text: response.text }),
        }),
      );
      expect(outcome).toEqual(leak ? { code: 'credential-exposure' } : { text: 'Synthetic answer.' });
      expect(server.requests).toHaveLength(1);
    }
  },
);

it.each(['chat', 'responses'] as const)(
  'rejects selected %s credentials revealed only after JSON decoding',
  async (api) => {
    const secret = 'fixture-decoded-secret';
    const encoded =
      '{"value":"' +
      [...secret].map((character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')).join('') +
      '"}';
    const parameters = {
      type: 'object',
      properties: { value: { type: 'string' } },
      required: ['value'],
      additionalProperties: false,
    };
    for (const tool of [false, true]) {
      const reply = !tool
        ? api === 'chat'
          ? chatReply(encoded)
          : responsesReply(encoded)
        : api === 'chat'
          ? {
              ...chatReply(),
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ type: 'function', id: 'call', function: { name: 'lookup', arguments: encoded } }],
                  },
                },
              ],
            }
          : {
              ...responsesReply(),
              output: [{ type: 'function_call', call_id: 'call', name: 'lookup', arguments: encoded }],
            };
      const server = await wire(api, (_input, response) => response.end(JSON.stringify(reply)));
      const request = tool
        ? { ...fixtureRequest(), tools: [{ name: 'lookup', description: '', parameters }] }
        : { ...fixtureRequest(), output: { mode: 'portable-json' as const, name: 'answer', schema: parameters } };
      const error = await failure(
        {
          ...fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
          credential: { kind: 'api-key', value: secret },
        },
        request,
      );
      expect(error).toMatchObject({ code: 'credential-exposure' });
      expect(`${error}${error.stack}${JSON.stringify(error)}`).not.toContain(secret);
      expect(server.requests).toHaveLength(1);
    }
  },
);

it('isolates concurrent selected credentials, auth-none and endpoints from ambient SDK configuration', async () => {
  const a = await wire('chat');
  const b = await wire('responses');
  const ambient = await wire('chat');
  vi.stubEnv('OPENAI_API_KEY', 'ambient-secret');
  vi.stubEnv('OPENAI_ADMIN_KEY', 'ambient-admin');
  vi.stubEnv('OPENAI_ORG_ID', 'ambient-org');
  vi.stubEnv('OPENAI_PROJECT_ID', 'ambient-project');
  vi.stubEnv('OPENAI_BASE_URL', ambient.baseURL);
  vi.stubEnv('OPENAI_LOG', 'debug');
  vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'Authorization: Bearer ambient-secret\nX-ambient-secret: ambient-secret');
  const driver = new OpenAiDriver();
  await Promise.all([
    Effect.runPromise(
      driver.generate(
        {
          ...fixtureBinding(a.baseURL),
          id: 'a',
          model: 'a',
          credential: { kind: 'api-key', value: 'selected-secret-a' },
        },
        fixtureRequest(),
      ),
    ),
    Effect.runPromise(
      driver.generate(
        {
          ...fixtureBinding(b.baseURL, 'openai-responses'),
          id: 'b',
          credential: { kind: 'api-key', value: 'selected-secret-b' },
        },
        fixtureRequest(),
      ),
    ),
    Effect.runPromise(driver.generate({ ...fixtureBinding(a.baseURL), id: 'none', model: 'none' }, fixtureRequest())),
  ]);
  expect(a.requests.find((request) => request.body.model === 'a')?.headers.authorization).toBe(
    'Bearer selected-secret-a',
  );
  expect(a.requests.find((request) => request.body.model === 'none')?.headers.authorization).toBeUndefined();
  expect(b.requests[0]?.headers.authorization).toBe('Bearer selected-secret-b');
  expect(ambient.requests).toHaveLength(0);
  for (const request of [...a.requests, ...b.requests]) {
    expect(request.headers['x-ambient-secret']).toBeUndefined();
    expect(request.headers['openai-organization']).toBeUndefined();
    expect(request.headers['openai-project']).toBeUndefined();
    expect(JSON.stringify(request.body)).not.toMatch(/selected-secret|ambient-secret/u);
  }
});

it.each(['chat', 'responses'] as const)(
  'does not follow %s redirects or move a credential to another origin',
  async (api) => {
    const destination = await wire(api);
    const server = await wire(api, (_input, response) => {
      response.writeHead(307, {
        location: `${destination.baseURL}/${api === 'chat' ? 'chat/completions' : 'responses'}`,
      });
      response.end();
    });
    const binding = {
      ...fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
      credential: { kind: 'api-key' as const, value: 'fixture-secret' },
    };
    expect(await failure(binding, fixtureRequest())).toMatchObject({ code: 'provider', status: 307 });
    expect(destination.requests).toHaveLength(0);
    expect(server.requests).toHaveLength(1);
  },
);

it.each(['chat', 'responses'] as const)(
  'makes one %s attempt on a retryable provider error and exposes no raw error',
  async (api) => {
    const server = await wire(api, (_input, response) => {
      response.writeHead(503);
      response.end('selected-secret-in-error');
    });
    const error = await failure(
      {
        ...fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        credential: { kind: 'api-key', value: 'selected-secret-in-error' },
      },
      fixtureRequest(),
    );
    expect(error).toMatchObject({ code: 'provider', status: 503 });
    expect(`${error}${error.stack}${JSON.stringify(error)}`).not.toContain('selected-secret-in-error');
    expect(server.requests).toHaveLength(1);
  },
);

it.each(['chat', 'responses'] as const)(
  'bounds the %s response body and does not retry an oversized result',
  async (api) => {
    const server = await wire(api);
    const request = fixtureRequest();
    expect(
      await failure(fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'), {
        ...request,
        limits: { ...request.limits, maxResponseBytes: 32 },
      }),
    ).toMatchObject({ code: 'invalid-response' });
    expect(server.requests).toHaveLength(1);
  },
);

it.each(['chat', 'responses'] as const)(
  'rejects credentials echoed in a successful %s payload without exposing continuation',
  async (api) => {
    const secret = 'fixture-secret-echo';
    const server = await wire(api, (_input, response) =>
      response.end(JSON.stringify(api === 'chat' ? chatReply(secret) : responsesReply(secret))),
    );
    const error = await failure(
      {
        ...fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        credential: { kind: 'api-key', value: secret },
      },
      fixtureRequest(),
    );
    expect(error).toMatchObject({ code: 'credential-exposure' });
    expect(`${error}${error.stack}${JSON.stringify(error)}`).not.toContain(secret);
  },
);

it.each(['chat', 'responses'] as const)(
  'cancels a stalled %s request at its original single-turn deadline',
  async (api) => {
    let closed = false;
    const server = await wire(api, (_input, response) => {
      response.once('close', () => {
        closed = true;
      });
    });
    const request = fixtureRequest();
    expect(
      await failure(fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'), {
        ...request,
        limits: { ...request.limits, timeoutMs: 500 },
      }),
    ).toMatchObject({ code: 'timeout' });
    await expect.poll(() => closed).toBe(true);
    expect(server.requests).toHaveLength(1);
  },
);

it('does not dispatch after preflight/SDK setup exhausts the original turn allowance', async () => {
  vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(3_000);
  const server = await wire('chat');
  expect(await failure(fixtureBinding(server.baseURL), fixtureRequest())).toMatchObject({ code: 'timeout' });
  expect(server.requests).toHaveLength(0);
});

it('does not expose a result after the original turn deadline, including decode/validation time', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const server = await wire('chat', (_input, response) => {
    now = 3_000;
    response.end(JSON.stringify(chatReply()));
  });
  const error = await failure(fixtureBinding(server.baseURL), fixtureRequest());
  expect(error).toMatchObject({ code: 'timeout', usage: { inputTokens: 11, outputTokens: 7 } });
  expect(server.requests).toHaveLength(1);
});

it('rejects malformed UTF-8 rather than replacing bytes in a provider answer', async () => {
  const server = await wire('chat', (_input, response) => {
    const bytes = Buffer.from(JSON.stringify(chatReply('marker')));
    bytes[bytes.indexOf('marker')] = 255;
    response.end(bytes);
  });
  expect(await failure(fixtureBinding(server.baseURL), fixtureRequest())).toMatchObject({ code: 'invalid-response' });
});

it('rejects non-JSON protocol content types instead of silently changing the wire format', async () => {
  const server = await wire('chat', (_input, response) => {
    response.setHeader('content-type', 'text/plain');
    response.end(JSON.stringify(chatReply()));
  });
  expect(await failure(fixtureBinding(server.baseURL), fixtureRequest())).toMatchObject({ code: 'invalid-response' });
});

it.each(['chat', 'responses'] as const)(
  'propagates caller Effect cancellation into an active %s HTTP request',
  async (api) => {
    let accepted = (): void => {};
    let closed = false;
    const started = new Promise<void>((resolve) => {
      accepted = resolve;
    });
    const server = await wire(api, (_input, response) => {
      response.once('close', () => {
        closed = true;
      });
      accepted();
    });
    const controller = new AbortController();
    const running = Effect.runPromise(
      new OpenAiDriver().generate(
        fixtureBinding(server.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'),
        fixtureRequest(),
      ),
      { signal: controller.signal },
    );
    await started;
    controller.abort();
    await expect(running).rejects.toBeDefined();
    await expect.poll(() => closed).toBe(true);
    expect(server.requests).toHaveLength(1);
  },
);
