import {
  ModelFailure,
  type JsonObject,
  type JsonValue,
  type ModelFailureCode,
  type ModelMessage,
  type ModelRequest,
  type ModelRejection,
  type ModelTool,
  type OutputPolicy,
  type ResolvedModelBinding,
} from './types.ts';

function contractFailure(code: ModelFailureCode, subcode: ModelRejection['subcode']): ModelFailure {
  return new ModelFailure(code, undefined, code === 'invalid-response' ? { rejection: { subcode } } : undefined);
}
export function object(value: unknown, code: ModelFailureCode): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw contractFailure(code, 'native-type');
  if (
    Reflect.ownKeys(value).some((key) => typeof key !== 'string') ||
    Object.values(Object.getOwnPropertyDescriptors(value)).some((descriptor) => !('value' in descriptor))
  )
    throw contractFailure(code, 'native-shape');
  return value as Record<string, unknown>; // The plain-object/data-property checks establish a string-keyed record.
}
export function keys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  code: ModelFailureCode,
  required = allowed,
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw contractFailure(code, 'native-unexpected-field');
  if (required.some((key) => !Object.hasOwn(value, key))) throw contractFailure(code, 'native-missing-field');
}
export function text(value: unknown, code: ModelFailureCode, max = 1024): string {
  if (typeof value !== 'string') throw contractFailure(code, 'native-type');
  if (value.length > max) throw contractFailure(code, 'native-limit');
  // eslint-disable-next-line no-control-regex -- Reject C0/DEL in single-line metadata and selected credentials.
  if (/[\u0000-\u001f\u007f]/u.test(value)) throw contractFailure(code, 'native-value');
  return value;
}
function choice<T extends string>(value: unknown, allowed: readonly T[], code: ModelFailureCode): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new ModelFailure(code);
  return found;
}
function dataArray(value: unknown, code: ModelFailureCode, maximum: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum)
    throw new ModelFailure(code);
  const names = Reflect.ownKeys(value);
  if (
    names.length !== value.length + 1 ||
    names.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'length' && (!/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= value.length)),
    ) ||
    Object.values(Object.getOwnPropertyDescriptors(value)).some((descriptor) => !('value' in descriptor))
  )
    throw new ModelFailure(code);
  return value;
}
function choices<T extends string>(value: unknown, allowed: readonly T[]): readonly T[] {
  const result = dataArray(value, 'invalid-binding', allowed.length).map((item) =>
    choice(item, allowed, 'invalid-binding'),
  );
  if (new Set(result).size !== result.length) throw new ModelFailure('invalid-binding');
  return result;
}

/** Validate a binding already selected by trusted application configuration; never discover credentials. */
export function parseModelBinding(value: unknown): ResolvedModelBinding {
  const code = 'invalid-binding';
  const input = object(value, code);
  keys(input, ['id', 'driver', 'protocol', 'provider', 'baseURL', 'model', 'credential', 'capabilities'], code);
  const id = text(input.id, code, 128);
  const provider = text(input.provider, code, 128);
  const model = text(input.model, code, 256);
  if (!id || !provider || !model) throw new ModelFailure(code);
  const baseURL = text(input.baseURL, code, 2048);
  let url: URL;
  try {
    url = new URL(baseURL);
  } catch {
    throw new ModelFailure(code);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    baseURL.includes('?') ||
    baseURL.includes('#')
  )
    throw new ModelFailure(code);
  const auth = object(input.credential, code);
  const credential =
    auth.kind === 'none'
      ? (() => {
          keys(auth, ['kind'], code);
          return { kind: 'none' as const };
        })()
      : (() => {
          keys(auth, ['kind', 'value'], code);
          if (auth.kind !== 'api-key') throw new ModelFailure(code);
          const value = text(auth.value, code, 16_384);
          if (!value) throw new ModelFailure(code);
          return { kind: 'api-key' as const, value };
        })();
  if (credential.kind === 'api-key') {
    let decoded: string;
    try {
      decoded = decodeURIComponent(baseURL);
    } catch {
      throw new ModelFailure(code);
    }
    if ([id, provider, model, baseURL, decoded].some((field) => field.includes(credential.value)))
      throw new ModelFailure(code);
  }
  const capabilities = object(input.capabilities, code);
  keys(
    capabilities,
    ['tools', 'strictJson', 'jsonObject', 'temperature', 'reasoningEfforts', 'reasoningSummaries'],
    code,
    ['tools', 'strictJson', 'temperature', 'reasoningEfforts', 'reasoningSummaries'],
  );
  if (
    typeof capabilities.tools !== 'boolean' ||
    typeof capabilities.strictJson !== 'boolean' ||
    (capabilities.jsonObject !== undefined && typeof capabilities.jsonObject !== 'boolean') ||
    typeof capabilities.temperature !== 'boolean'
  )
    throw new ModelFailure(code);
  return {
    id,
    provider,
    model,
    baseURL,
    driver: choice(input.driver, ['openai', 'anthropic', 'gemini'], code),
    protocol: choice(
      input.protocol,
      ['openai-chat-completions', 'openai-responses', 'anthropic-messages', 'gemini-generate-content'],
      code,
    ),
    credential,
    capabilities: {
      tools: capabilities.tools,
      strictJson: capabilities.strictJson,
      ...(capabilities.jsonObject === undefined ? {} : { jsonObject: capabilities.jsonObject }),
      temperature: capabilities.temperature,
      reasoningEfforts: choices(capabilities.reasoningEfforts, [
        'none',
        'minimal',
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
      ]),
      reasoningSummaries: choices(capabilities.reasoningSummaries, ['auto', 'concise', 'detailed']),
    },
  };
}

export function json(value: unknown, code: ModelFailureCode): JsonValue {
  let nodes = 0;
  let bytes = 0;
  const visit = (input: unknown, depth: number): JsonValue => {
    if (++nodes > 20_000 || depth > 32 || bytes > 4_194_304) throw new ModelFailure(code);
    if (input === null || typeof input === 'boolean') return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (typeof input === 'string') {
      bytes += Buffer.byteLength(input);
      if (bytes > 4_194_304) throw new ModelFailure(code);
      return input;
    }
    if (Array.isArray(input)) {
      return dataArray(input, code, 4096).map((item) => visit(item, depth + 1));
    }
    const record = object(input, code);
    const result: Record<string, JsonValue> = Object.create(null);
    for (const [key, item] of Object.entries(record)) {
      bytes += Buffer.byteLength(key);
      result[key] = visit(item, depth + 1);
    }
    return result;
  };
  const result = visit(value, 0);
  if (Buffer.byteLength(JSON.stringify(result)) > 4_194_304) throw new ModelFailure(code);
  return result;
}
export function jsonObject(value: unknown, code: ModelFailureCode): JsonObject {
  const clean = json(value, code);
  object(clean, code);
  return clean as JsonObject; // json() validates every value; object() excludes null and arrays.
}
export function integer(value: unknown, code: ModelFailureCode, maximum: number, minimum = 1): number {
  if (typeof value !== 'number') throw contractFailure(code, 'native-type');
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw contractFailure(code, 'native-value');
  return value;
}
function content(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > 1_048_576)
    throw new ModelFailure('invalid-request');
  return value;
}
export function toolName(value: unknown, code: ModelFailureCode): string {
  const result = text(value, code, 64);
  if (!/^[a-zA-Z0-9_-]+$/u.test(result)) throw contractFailure(code, 'native-value');
  return result;
}
export function parseModelRequest(value: unknown): ModelRequest {
  const code = 'invalid-request';
  const input = object(json(value, code), code);
  keys(
    input,
    ['messages', 'tools', 'output', 'maxOutputTokens', 'limits', 'reasoning', 'temperature', 'continuation'],
    code,
    ['messages', 'tools', 'output', 'maxOutputTokens', 'limits'],
  );
  if (
    !Array.isArray(input.messages) ||
    input.messages.length < 1 ||
    input.messages.length > 256 ||
    !Array.isArray(input.tools) ||
    input.tools.length > 64
  )
    throw new ModelFailure(code);
  const messages: ModelMessage[] = input.messages.map((value) => {
    const item = object(value, code);
    if (item.role === 'tool') {
      keys(item, ['role', 'callId', 'content'], code);
      return { role: 'tool', callId: text(item.callId, code, 256), content: content(item.content) };
    }
    keys(item, ['role', 'content'], code);
    return { role: choice(item.role, ['system', 'user', 'assistant'], code), content: content(item.content) };
  });
  const tools: ModelTool[] = input.tools.map((value) => {
    const item = object(value, code);
    keys(item, ['name', 'description', 'parameters'], code);
    const parameters = jsonObject(item.parameters, code);
    if (parameters.type !== 'object') throw new ModelFailure(code);
    return { name: toolName(item.name, code), description: content(item.description), parameters };
  });
  if (new Set(tools.map((tool) => tool.name)).size !== tools.length) throw new ModelFailure(code);
  const output = object(input.output, code);
  let policy: OutputPolicy;
  if (output.mode === 'text') {
    keys(output, ['mode'], code);
    policy = { mode: 'text' };
  } else {
    keys(output, ['mode', 'name', 'schema'], code);
    policy = {
      mode: choice(output.mode, ['strict-json', 'portable-json', 'json-object'], code),
      name: toolName(output.name, code),
      schema: jsonObject(output.schema, code),
    };
  }
  const limits = object(input.limits, code);
  keys(limits, ['timeoutMs', 'maxRequestBytes', 'maxResponseBytes'], code);
  const reasoning = input.reasoning === undefined ? undefined : object(input.reasoning, code);
  if (reasoning !== undefined) {
    keys(reasoning, ['effort', 'summary'], code, []);
    if (Object.keys(reasoning).length === 0) throw new ModelFailure(code);
  }
  if (
    input.temperature !== undefined &&
    (typeof input.temperature !== 'number' ||
      !Number.isFinite(input.temperature) ||
      input.temperature < 0 ||
      input.temperature > 2)
  )
    throw new ModelFailure(code);
  const continuation = input.continuation === undefined ? undefined : object(input.continuation, code);
  if (continuation !== undefined) {
    keys(continuation, ['version', 'binding', 'state'], code);
    if (continuation.version !== 1) throw new ModelFailure(code);
  }
  const request: ModelRequest = {
    messages,
    tools,
    output: policy,
    maxOutputTokens: integer(input.maxOutputTokens, code, Number.MAX_SAFE_INTEGER),
    limits: {
      timeoutMs: integer(limits.timeoutMs, code, 120_000),
      maxRequestBytes: integer(limits.maxRequestBytes, code, 4_194_304),
      maxResponseBytes: integer(limits.maxResponseBytes, code, 4_194_304),
    },
    ...(reasoning === undefined
      ? {}
      : {
          reasoning: {
            ...(reasoning.effort === undefined
              ? {}
              : {
                  effort: choice(reasoning.effort, ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'], code),
                }),
            ...(reasoning.summary === undefined
              ? {}
              : { summary: choice(reasoning.summary, ['auto', 'concise', 'detailed'], code) }),
          },
        }),
    ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
    ...(continuation === undefined
      ? {}
      : {
          continuation: {
            version: 1,
            binding: text(continuation.binding, code, 256),
            state: content(continuation.state),
          },
        }),
  };
  if (Buffer.byteLength(JSON.stringify(request)) > request.limits.maxRequestBytes) throw new ModelFailure(code);
  return request;
}
