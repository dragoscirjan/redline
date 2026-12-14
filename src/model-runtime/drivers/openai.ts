import { createHash } from 'node:crypto';
import { Effect } from 'effect';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { ResponseInput } from 'openai/resources/responses/responses';
import type { SchemaValidator } from '../../schema.ts';
import {
  integer,
  json,
  jsonObject,
  object,
  parseModelBinding,
  parseModelRequest,
  text,
  toolName,
} from '../contracts.ts';
import { compileModelSchema, parseModelJson } from '../output.ts';
import { atResponsePath, rejectNative, safeModelRejection } from '../rejection.ts';
import {
  ModelFailure,
  type ConversationCheckpoint,
  type JsonValue,
  type ModelCapabilities,
  type ModelContinuation,
  type ModelDriver,
  type ModelRequest,
  type ModelResponse,
  type ResolvedModelBinding,
} from '../types.ts';
import { validateStrictSchema } from './openai/schema.ts';
import { chatMessage, history, responseItem } from './openai/state.ts';
import { createClient, exposesCredential, guardJsonCredential, modelFailure } from './openai/transport.ts';

function bindingKey(binding: ResolvedModelBinding): string {
  return createHash('sha256')
    .update(JSON.stringify({ ...binding, credential: { kind: binding.credential.kind } }))
    .digest('hex');
}
function count(value: unknown): number | null {
  return value === null || value === undefined ? null : integer(value, 'invalid-response', Number.MAX_SAFE_INTEGER, 0);
}
function usage(value: unknown, responses = false): ModelResponse['usage'] {
  const input = value === undefined || value === null ? {} : object(value, 'invalid-response');
  const field = <T>(name: string, operation: () => T) => atResponsePath(`/usage/${name}`, operation);
  const inputName = responses ? 'input_tokens' : 'prompt_tokens';
  const outputName = responses ? 'output_tokens' : 'completion_tokens';
  const promptName = responses ? 'input_tokens_details' : 'prompt_tokens_details';
  const completionName = responses ? 'output_tokens_details' : 'completion_tokens_details';
  const prompt = field(promptName, () => object(input[promptName] ?? {}, 'invalid-response'));
  const completion = field(completionName, () => object(input[completionName] ?? {}, 'invalid-response'));
  return {
    inputTokens: field(inputName, () => count(input[inputName])),
    outputTokens: field(outputName, () => count(input[outputName])),
    totalTokens: field('total_tokens', () => count(input.total_tokens)),
    cachedInputTokens: field(`${promptName}/cached_tokens`, () => count(prompt.cached_tokens)),
    reasoningTokens: field(`${completionName}/reasoning_tokens`, () => count(completion.reasoning_tokens)),
  };
}
function continuation(
  binding: ResolvedModelBinding,
  native: unknown,
  request: ModelRequest,
  calls: ModelResponse['toolCalls'],
): ModelContinuation {
  if (!Array.isArray(native) || native.length > 256) rejectNative('native-continuation');
  const state = JSON.stringify(json(native, 'invalid-response'));
  if (Buffer.byteLength(state) > request.limits.maxRequestBytes) rejectNative('native-continuation');
  const value: ModelContinuation = { version: 1, binding: bindingKey(binding), state };
  const messages: ModelRequest['messages'] =
    calls.length === 0
      ? [{ role: 'user', content: '' }]
      : calls.map((call) => ({ role: 'tool', callId: call.id, content: '' }));
  // Reuse the neutral request validator: escaping, selected controls and every pending result ID consume bytes too.
  try {
    parseModelRequest({ ...request, messages, continuation: value });
  } catch {
    rejectNative('native-continuation');
  }
  return value;
}
function toolCall(
  id: unknown,
  name: unknown,
  args: unknown,
  validators: ReadonlyMap<string, SchemaValidator>,
  path: { readonly name: string; readonly id: string; readonly arguments: string },
  credential: string | undefined,
): ModelResponse['toolCalls'][number] {
  const called = atResponsePath(path.name, () => toolName(name, 'invalid-response'));
  const validate = validators.get(called);
  if (validate === undefined) rejectNative('native-tool-name', path.name);
  if (typeof args !== 'string') rejectNative('native-type', path.arguments);
  const callId = atResponsePath(path.id, () => text(id, 'invalid-response', 256));
  if (!callId) rejectNative('native-tool-id', path.id);
  guardJsonCredential(args, credential);
  try {
    return { id: callId, name: called, arguments: jsonObject(parseModelJson(args, validate), 'invalid-response') };
  } catch (error) {
    if (!(error instanceof ModelFailure) || error.rejection === undefined) throw error;
    throw new ModelFailure(error.code, error.status, {
      rejection: { ...error.rejection, path: `${path.arguments}${error.rejection.path ?? ''}` },
      ...(error.rejections === undefined
        ? {}
        : {
            rejections: error.rejections.map((issue) => ({ ...issue, path: `${path.arguments}${issue.path ?? ''}` })),
          }),
    });
  }
}
function toolRecovery(
  binding: ResolvedModelBinding,
  native: unknown,
  request: ModelRequest,
  pending: readonly { readonly id: string; readonly name: string; readonly arguments: string }[],
): (ConversationCheckpoint & { readonly responseBytes: number }) | undefined {
  if (
    pending.length === 0 ||
    pending.length > 64 ||
    new Set(pending.map((call) => call.id)).size !== pending.length ||
    pending.some((call) => !request.tools.some((tool) => tool.name === call.name))
  )
    return undefined;
  const credential = binding.credential.kind === 'api-key' ? binding.credential.value : undefined;
  for (const call of pending) guardJsonCredential(call.arguments, credential);
  const messages = pending.map((call) => ({
    role: 'tool' as const,
    callId: call.id,
    content: '{"status":"tool-error","code":"tool-arguments-invalid"}',
  }));
  try {
    const checkpoint = {
      continuation: continuation(
        binding,
        native,
        request,
        pending.map((call) => ({ ...call, arguments: {} })),
      ),
      messages,
    };
    return { ...checkpoint, responseBytes: Buffer.byteLength(JSON.stringify(checkpoint)) };
  } catch (error) {
    if (error instanceof ModelFailure && error.rejection?.subcode === 'native-continuation') return undefined;
    throw error;
  }
}
function checkToolResults(past: unknown[], request: ModelRequest): void {
  const pending = new Set<string>();
  for (const value of past) {
    const item = object(value, 'invalid-request');
    if (Array.isArray(item.tool_calls))
      for (const value of item.tool_calls) pending.add(text(object(value, 'invalid-request').id, 'invalid-request'));
    if (item.type === 'function_call') pending.add(text(item.call_id, 'invalid-request'));
    if (item.role === 'tool') {
      if (!pending.delete(text(item.tool_call_id, 'invalid-request'))) throw new ModelFailure('invalid-request');
    }
    if (item.type === 'function_call_output') {
      if (!pending.delete(text(item.call_id, 'invalid-request'))) throw new ModelFailure('invalid-request');
    }
  }
  for (const message of request.messages)
    if (message.role === 'tool' && !pending.delete(message.callId)) throw new ModelFailure('invalid-request');
  if (pending.size !== 0) throw new ModelFailure('invalid-request');
}
function openAiBinding(value: unknown): ResolvedModelBinding {
  const binding = parseModelBinding(value);
  if (binding.driver !== 'openai' || !['openai-chat-completions', 'openai-responses'].includes(binding.protocol))
    throw new ModelFailure('unsupported-control');
  return binding;
}

export class OpenAiDriver implements ModelDriver {
  generate(selected: ResolvedModelBinding, requested: ModelRequest): Effect.Effect<ModelResponse, Error> {
    return Effect.try({ try: () => parseModelRequest(requested), catch: modelFailure }).pipe(
      Effect.flatMap((request) =>
        this.generateRequest(selected, request).pipe(
          Effect.timeoutOrElse({
            duration: request.limits.timeoutMs,
            orElse: () => Effect.fail(new ModelFailure('timeout')),
          }),
        ),
      ),
    );
  }
  private generateRequest(selected: ResolvedModelBinding, request: ModelRequest): Effect.Effect<ModelResponse, Error> {
    return Effect.tryPromise({
      try: async (signal) => {
        const started = performance.now();
        let deadline: number | undefined;
        let observedUsage: ModelResponse['usage'] | undefined;
        let observedFinish: string | undefined;
        let credential: string | undefined;
        let recovery: (ConversationCheckpoint & { readonly responseBytes: number }) | undefined;
        try {
          const binding = openAiBinding(selected);
          credential = binding.credential.kind === 'api-key' ? binding.credential.value : undefined;
          deadline = started + request.limits.timeoutMs;
          if (request.tools.length && !binding.capabilities.tools) throw new ModelFailure('unsupported-control');
          if (request.output.mode === 'strict-json' && !binding.capabilities.strictJson)
            throw new ModelFailure('unsupported-control');
          if (
            request.output.mode === 'json-object' &&
            (binding.protocol !== 'openai-chat-completions' || binding.capabilities.jsonObject !== true)
          )
            throw new ModelFailure('unsupported-control');
          if (
            request.reasoning?.effort !== undefined &&
            !binding.capabilities.reasoningEfforts.includes(request.reasoning.effort)
          )
            throw new ModelFailure('unsupported-control');
          if (
            request.reasoning?.summary !== undefined &&
            (binding.protocol !== 'openai-responses' ||
              !binding.capabilities.reasoningSummaries.includes(request.reasoning.summary))
          )
            throw new ModelFailure('unsupported-control');
          if (request.temperature !== undefined && !binding.capabilities.temperature)
            throw new ModelFailure('unsupported-control');
          if (request.continuation !== undefined && request.continuation.binding !== bindingKey(binding))
            throw new ModelFailure('invalid-request');
          const past = request.continuation === undefined ? [] : history(request.continuation.state);
          const validate =
            request.output.mode === 'text'
              ? undefined
              : await Effect.runPromise(compileModelSchema(request.output.schema), { signal });
          if (request.output.mode === 'strict-json') validateStrictSchema(request.output.schema);
          if (request.output.mode === 'json-object' && request.output.schema.type !== 'object')
            throw new ModelFailure('invalid-request');
          const validators = new Map<string, SchemaValidator>();
          for (const tool of request.tools)
            validators.set(tool.name, await Effect.runPromise(compileModelSchema(tool.parameters), { signal }));
          const source = request.messages;
          // Generated formatting policy is per-turn control, not caller conversation history.
          const instruction =
            request.output.mode === 'portable-json' || request.output.mode === 'json-object'
              ? {
                  role: 'system' as const,
                  content: `Return only one JSON value matching this schema: ${JSON.stringify(request.output.schema)}`,
                }
              : undefined;
          const remaining = Math.ceil(deadline - performance.now());
          if (remaining <= 0) throw new ModelFailure('timeout');
          const runSignal = signal;
          const client = createClient(binding, request, deadline);
          let result: Record<string, unknown>;
          let output = '';
          let calls: ModelResponse['toolCalls'][number][] = [];
          let native: unknown;
          let nativeFinish: string;
          if (binding.protocol === 'openai-responses') {
            const previous = past.map((value) => responseItem(value, 'invalid-request'));
            checkToolResults(previous, request);
            const input: ResponseInput = [
              ...previous,
              ...source.map((message) =>
                message.role === 'tool'
                  ? { type: 'function_call_output' as const, call_id: message.callId, output: message.content }
                  : { role: message.role, content: message.content },
              ),
            ];
            if (input.length >= 256) throw new ModelFailure('invalid-request');
            result = object(
              await client.responses
                .create(
                  {
                    model: binding.model,
                    input: instruction === undefined ? input : [instruction, ...input],
                    max_output_tokens: request.maxOutputTokens,
                    stream: false,
                    store: false,
                    include: ['reasoning.encrypted_content'],
                    ...(request.tools.length === 0
                      ? {}
                      : {
                          tools: request.tools.map((tool) => ({
                            type: 'function' as const,
                            name: tool.name,
                            description: tool.description,
                            parameters: tool.parameters,
                            strict: false,
                          })),
                        }),
                    ...(request.output.mode !== 'strict-json'
                      ? {}
                      : {
                          text: {
                            format: {
                              type: 'json_schema',
                              name: request.output.name,
                              strict: true,
                              schema: request.output.schema,
                            },
                          },
                        }),
                    ...(request.reasoning === undefined ? {} : { reasoning: request.reasoning }),
                    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
                  },
                  { signal: runSignal },
                )
                .asResponse()
                .then((response) => response.json()),
              'invalid-response',
            );
            if (result.object !== 'response' || !Array.isArray(result.output) || result.output.length > 256)
              rejectNative('native-envelope', '');
            if (
              typeof result.status === 'string' &&
              ['completed', 'incomplete', 'failed', 'cancelled', 'in_progress', 'queued'].includes(result.status)
            )
              observedFinish = result.status;
            observedUsage = atResponsePath('/usage', () => usage(result.usage, true));
            if (observedFinish === undefined) rejectNative('native-finish', '/status');
            if (result.error != null || result.status === 'failed') throw new ModelFailure('provider');
            if (result.status !== 'completed') throw new ModelFailure('incomplete');
            const items = result.output.map((value, index) =>
              atResponsePath(`/output/${index}`, () => responseItem(value, 'invalid-response', `/output/${index}`)),
            );
            let finalAnswer: string | undefined;
            try {
              for (const [index, value] of result.output.entries()) {
                const item = object(value, 'invalid-response');
                if (item.type === 'function_call')
                  calls.push(
                    toolCall(
                      item.call_id,
                      item.name,
                      item.arguments,
                      validators,
                      {
                        id: `/output/${index}/call_id`,
                        name: `/output/${index}/name`,
                        arguments: `/output/${index}/arguments`,
                      },
                      credential,
                    ),
                  );
                else if (item.type === 'message' && Array.isArray(item.content)) {
                  if (item.phase === 'final_answer') finalAnswer ??= '';
                  for (const value of item.content) {
                    const part = object(value, 'invalid-response');
                    if (typeof part.text !== 'string') rejectNative('native-type', `/output/${index}/content`);
                    output += part.text;
                    if (item.phase === 'final_answer') finalAnswer += part.text;
                  }
                } else if (item.type !== 'reasoning') rejectNative('native-value', `/output/${index}/type`);
              }
            } catch (error) {
              if (error instanceof ModelFailure && error.code === 'output-schema')
                recovery = toolRecovery(
                  binding,
                  [...input, ...items],
                  request,
                  result.output.flatMap((value) => {
                    const item = object(value, 'invalid-response');
                    return item.type === 'function_call' &&
                      typeof item.call_id === 'string' &&
                      typeof item.name === 'string' &&
                      typeof item.arguments === 'string'
                      ? [{ id: item.call_id, name: item.name, arguments: item.arguments }]
                      : [];
                  }),
                );
              throw error;
            }
            if (
              !result.output.some((value) =>
                ['message', 'function_call'].includes(String(object(value, 'invalid-response').type)),
              )
            )
              rejectNative('native-envelope', '/output');
            if (finalAnswer !== undefined) output = finalAnswer;
            native = [...input, ...items];
            nativeFinish = 'completed';
          } else {
            const previous = past.map((value) => chatMessage(value, 'invalid-request'));
            checkToolResults(previous, request);
            const messages: ChatCompletionMessageParam[] = [
              ...previous,
              ...source.map((message) =>
                message.role === 'tool'
                  ? { role: 'tool' as const, tool_call_id: message.callId, content: message.content }
                  : { role: message.role, content: message.content },
              ),
            ];
            if (messages.length >= 256) throw new ModelFailure('invalid-request');
            result = object(
              await client.chat.completions
                .create(
                  {
                    model: binding.model,
                    messages: instruction === undefined ? messages : [instruction, ...messages],
                    max_completion_tokens: request.maxOutputTokens,
                    stream: false,
                    store: false,
                    ...(request.tools.length === 0
                      ? {}
                      : {
                          tools: request.tools.map((tool) => ({
                            type: 'function' as const,
                            function: {
                              name: tool.name,
                              description: tool.description,
                              parameters: tool.parameters,
                              strict: false,
                            },
                          })),
                        }),
                    ...(request.output.mode === 'strict-json'
                      ? {
                          response_format: {
                            type: 'json_schema',
                            json_schema: { name: request.output.name, strict: true, schema: request.output.schema },
                          },
                        }
                      : request.output.mode === 'json-object'
                        ? { response_format: { type: 'json_object' } }
                        : {}),
                    ...(request.reasoning?.effort === undefined ? {} : { reasoning_effort: request.reasoning.effort }),
                    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
                  },
                  { signal: runSignal },
                )
                .asResponse()
                .then((response) => response.json()),
              'invalid-response',
            );
            if (result.object !== 'chat.completion' || !Array.isArray(result.choices) || result.choices.length !== 1)
              rejectNative('native-envelope', '');
            const first = result.choices[0];
            const choice = atResponsePath('/choices/0', () => object(first, 'invalid-response'));
            if (
              typeof choice.finish_reason === 'string' &&
              ['stop', 'tool_calls', 'length', 'content_filter', 'function_call'].includes(choice.finish_reason)
            )
              observedFinish = choice.finish_reason;
            observedUsage = atResponsePath('/usage', () => usage(result.usage));
            if (choice.finish_reason === 'length') throw new ModelFailure('incomplete');
            if (choice.finish_reason === 'content_filter') throw new ModelFailure('refusal');
            const message = atResponsePath('/choices/0/message', () =>
              chatMessage(choice.message, 'invalid-response', '/choices/0/message'),
            );
            if (message.role !== 'assistant') rejectNative('native-value', '/choices/0/message/role');
            output = typeof message.content === 'string' ? message.content : '';
            try {
              calls = (message.tool_calls ?? []).map((call, index) => {
                if (call.type !== 'function')
                  rejectNative('native-value', `/choices/0/message/tool_calls/${index}/type`);
                return toolCall(
                  call.id,
                  call.function.name,
                  call.function.arguments,
                  validators,
                  {
                    id: `/choices/0/message/tool_calls/${index}/id`,
                    name: `/choices/0/message/tool_calls/${index}/function/name`,
                    arguments: `/choices/0/message/tool_calls/${index}/function/arguments`,
                  },
                  credential,
                );
              });
            } catch (error) {
              if (
                error instanceof ModelFailure &&
                error.code === 'output-schema' &&
                choice.finish_reason === 'tool_calls'
              )
                recovery = toolRecovery(
                  binding,
                  [...messages, message],
                  request,
                  (message.tool_calls ?? []).flatMap((call) =>
                    call.type === 'function'
                      ? [{ id: call.id, name: call.function.name, arguments: call.function.arguments }]
                      : [],
                  ),
                );
              throw error;
            }
            const expectedFinish = calls.length ? 'tool_calls' : 'stop';
            if (choice.finish_reason !== expectedFinish) rejectNative('native-finish', '/choices/0/finish_reason');
            native = [...messages, message];
            nativeFinish = expectedFinish;
          }
          if (calls.length > 64 || new Set(calls.map((call) => call.id)).size !== calls.length)
            rejectNative(
              'native-tool-calls',
              binding.protocol === 'openai-responses' ? '/output' : '/choices/0/message/tool_calls',
            );
          const id = atResponsePath('/id', () => text(result.id, 'invalid-response'));
          const model = atResponsePath('/model', () => text(result.model, 'invalid-response'));
          if (!id) rejectNative('native-value', '/id');
          if (!model) rejectNative('native-value', '/model');
          let normalized: ModelResponse = {
            bindingId: binding.id,
            id,
            model,
            text: output,
            toolCalls: calls,
            finish: calls.length ? 'tool-calls' : 'stop',
            nativeFinish,
            usage: usage(result.usage, binding.protocol === 'openai-responses'),
            continuation: continuation(binding, native, request, calls),
          };
          if (validate !== undefined && calls.length === 0) {
            guardJsonCredential(output, credential);
            try {
              normalized = { ...normalized, json: parseModelJson(output, validate) };
            } catch (error) {
              if (error instanceof ModelFailure && error.code === 'output-schema') {
                let rejectedCandidate: JsonValue | undefined;
                try {
                  rejectedCandidate = json(JSON.parse(output), 'output-schema');
                } catch {
                  // Invalid or excessive JSON retains native recovery without a second parsed copy.
                }
                recovery = {
                  continuation: normalized.continuation,
                  messages: [],
                  ...(rejectedCandidate === undefined ? {} : { rejectedCandidate }),
                  responseBytes:
                    Buffer.byteLength(JSON.stringify(normalized)) +
                    (rejectedCandidate === undefined ? 0 : Buffer.byteLength(JSON.stringify(rejectedCandidate))),
                };
              }
              throw error;
            }
          }
          if (
            binding.credential.kind === 'api-key' &&
            exposesCredential([normalized.json, normalized.toolCalls], binding.credential.value)
          ) {
            throw new ModelFailure('credential-exposure', undefined, { guardOrigin: 'response' });
          }
          if (performance.now() >= deadline) throw new ModelFailure('timeout');
          return normalized;
        } catch (error) {
          const failure =
            deadline !== undefined && performance.now() >= deadline ? new ModelFailure('timeout') : modelFailure(error);
          const rejection = safeModelRejection(
            failure.rejection ??
              (failure.code === 'invalid-response' ? { subcode: 'native-shape', path: '' } : undefined),
          );
          const safeRejection =
            credential !== undefined && exposesCredential(rejection, credential) ? undefined : rejection;
          const rejections = failure.rejections?.slice(0, 8).flatMap((issue) => {
            const safe = safeModelRejection(issue);
            return safe === undefined || (credential !== undefined && exposesCredential(safe, credential))
              ? []
              : [safe];
          });
          const result = new ModelFailure(failure.code, failure.status, {
            ...(failure.guardOrigin === undefined ? {} : { guardOrigin: failure.guardOrigin }),
            ...(observedUsage === undefined ? {} : { usage: observedUsage }),
            ...(observedFinish === undefined ? {} : { nativeFinish: observedFinish }),
            ...(safeRejection === undefined ? {} : { rejection: safeRejection }),
            ...(rejections === undefined ? {} : { rejections }),
          });
          if (failure.code === 'output-schema' && recovery !== undefined) result.withRecovery(recovery);
          throw result;
        }
      },
      catch: modelFailure,
    });
  }

  capabilities(binding: ResolvedModelBinding): Effect.Effect<ModelCapabilities, Error> {
    return Effect.try({
      try: (): ModelCapabilities => {
        const selected = openAiBinding(binding);
        return {
          ...selected.capabilities,
          reasoningSummaries: selected.protocol === 'openai-responses' ? selected.capabilities.reasoningSummaries : [],
          source: 'declared',
          driver: selected.driver,
          protocol: selected.protocol,
          streaming: false,
          continuation: true,
        };
      },
      catch: modelFailure,
    });
  }
}
