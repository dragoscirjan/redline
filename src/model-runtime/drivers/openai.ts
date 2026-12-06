import { createHash } from 'node:crypto';
import type { ValidateFunction } from 'ajv';
import { Effect } from 'effect';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { ResponseInput } from 'openai/resources/responses/responses';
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
import {
  ModelFailure,
  type ModelCapabilities,
  type ModelContinuation,
  type ModelDriver,
  type ModelRequest,
  type ModelResponse,
  type ResolvedModelBinding,
} from '../types.ts';
import { validateStrictSchema } from './openai/schema.ts';
import { chatMessage, history, responseItem } from './openai/state.ts';
import { createClient, exposesCredential, modelFailure } from './openai/transport.ts';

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
  const prompt = input[responses ? 'input_tokens_details' : 'prompt_tokens_details'] ?? {};
  const completion = input[responses ? 'output_tokens_details' : 'completion_tokens_details'] ?? {};
  return {
    inputTokens: count(input[responses ? 'input_tokens' : 'prompt_tokens']),
    outputTokens: count(input[responses ? 'output_tokens' : 'completion_tokens']),
    totalTokens: count(input.total_tokens),
    cachedInputTokens: count(object(prompt, 'invalid-response').cached_tokens),
    reasoningTokens: count(object(completion, 'invalid-response').reasoning_tokens),
  };
}
function continuation(
  binding: ResolvedModelBinding,
  native: unknown,
  request: ModelRequest,
  calls: ModelResponse['toolCalls'],
): ModelContinuation {
  if (!Array.isArray(native) || native.length > 256) throw new ModelFailure('invalid-response');
  const state = JSON.stringify(json(native, 'invalid-response'));
  if (Buffer.byteLength(state) > Math.min(1_048_576, request.limits.maxRequestBytes))
    throw new ModelFailure('invalid-response');
  const value: ModelContinuation = { version: 1, binding: bindingKey(binding), state };
  const messages: ModelRequest['messages'] =
    calls.length === 0
      ? [{ role: 'user', content: '' }]
      : calls.map((call) => ({ role: 'tool', callId: call.id, content: '' }));
  // Reuse the neutral request validator: escaping, selected controls and every pending result ID consume bytes too.
  try {
    parseModelRequest({ ...request, messages, continuation: value });
  } catch {
    throw new ModelFailure('invalid-response');
  }
  return value;
}
function toolCall(
  id: unknown,
  name: unknown,
  args: unknown,
  validators: ReadonlyMap<string, ValidateFunction>,
): ModelResponse['toolCalls'][number] {
  const called = toolName(name, 'invalid-response');
  const validate = validators.get(called);
  if (validate === undefined || typeof args !== 'string') throw new ModelFailure('invalid-response');
  const callId = text(id, 'invalid-response', 256);
  if (!callId) throw new ModelFailure('invalid-response');
  return { id: callId, name: called, arguments: jsonObject(parseModelJson(args, validate), 'invalid-response') };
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
    return Effect.tryPromise({
      try: async (signal) => {
        const started = performance.now();
        let deadline: number | undefined;
        let observedUsage: ModelResponse['usage'] | undefined;
        let observedFinish: string | undefined;
        try {
          const binding = openAiBinding(selected);
          const request = parseModelRequest(requested);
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
          const validate = request.output.mode === 'text' ? undefined : compileModelSchema(request.output.schema);
          if (request.output.mode === 'strict-json') validateStrictSchema(request.output.schema);
          if (request.output.mode === 'json-object' && request.output.schema.type !== 'object')
            throw new ModelFailure('invalid-request');
          const validators = new Map(request.tools.map((tool) => [tool.name, compileModelSchema(tool.parameters)]));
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
          const runSignal = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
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
              await client.responses.create(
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
              ),
              'invalid-response',
            );
            if (result.object !== 'response' || !Array.isArray(result.output) || result.output.length > 256)
              throw new ModelFailure('invalid-response');
            observedUsage = usage(result.usage, true);
            if (
              typeof result.status === 'string' &&
              ['completed', 'incomplete', 'failed', 'cancelled', 'in_progress', 'queued'].includes(result.status)
            )
              observedFinish = result.status;
            if (observedFinish === undefined) throw new ModelFailure('invalid-response');
            if (result.error != null || result.status === 'failed') throw new ModelFailure('provider');
            if (result.status !== 'completed') throw new ModelFailure('incomplete');
            const items = result.output.map((value) => responseItem(value, 'invalid-response'));
            let finalAnswer: string | undefined;
            for (const value of result.output) {
              const item = object(value, 'invalid-response');
              if (item.type === 'function_call')
                calls.push(toolCall(item.call_id, item.name, item.arguments, validators));
              else if (item.type === 'message' && Array.isArray(item.content)) {
                if (item.phase === 'final_answer') finalAnswer ??= '';
                for (const value of item.content) {
                  const part = object(value, 'invalid-response');
                  if (typeof part.text !== 'string') throw new ModelFailure('invalid-response');
                  output += part.text;
                  if (item.phase === 'final_answer') finalAnswer += part.text;
                }
              } else if (item.type !== 'reasoning') throw new ModelFailure('invalid-response');
            }
            if (
              !result.output.some((value) =>
                ['message', 'function_call'].includes(String(object(value, 'invalid-response').type)),
              )
            )
              throw new ModelFailure('invalid-response');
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
              await client.chat.completions.create(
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
              ),
              'invalid-response',
            );
            if (result.object !== 'chat.completion' || !Array.isArray(result.choices) || result.choices.length !== 1)
              throw new ModelFailure('invalid-response');
            const choice = object(result.choices[0], 'invalid-response');
            observedUsage = usage(result.usage);
            if (
              typeof choice.finish_reason === 'string' &&
              ['stop', 'tool_calls', 'length', 'content_filter', 'function_call'].includes(choice.finish_reason)
            )
              observedFinish = choice.finish_reason;
            if (choice.finish_reason === 'length') throw new ModelFailure('incomplete');
            if (choice.finish_reason === 'content_filter') throw new ModelFailure('refusal');
            const message = chatMessage(choice.message, 'invalid-response');
            if (message.role !== 'assistant') throw new ModelFailure('invalid-response');
            output = typeof message.content === 'string' ? message.content : '';
            calls = (message.tool_calls ?? []).map((call) => {
              if (call.type !== 'function') throw new ModelFailure('invalid-response');
              return toolCall(call.id, call.function.name, call.function.arguments, validators);
            });
            const expectedFinish = calls.length ? 'tool_calls' : 'stop';
            if (choice.finish_reason !== expectedFinish) throw new ModelFailure('invalid-response');
            native = [...messages, message];
            nativeFinish = expectedFinish;
          }
          if (calls.length > 64 || new Set(calls.map((call) => call.id)).size !== calls.length)
            throw new ModelFailure('invalid-response');
          const id = text(result.id, 'invalid-response');
          const model = text(result.model, 'invalid-response');
          if (!id || !model) throw new ModelFailure('invalid-response');
          const normalized: ModelResponse = {
            bindingId: binding.id,
            id,
            model,
            text: output,
            toolCalls: calls,
            finish: calls.length ? 'tool-calls' : 'stop',
            nativeFinish,
            usage: usage(result.usage, binding.protocol === 'openai-responses'),
            continuation: continuation(binding, native, request, calls),
            ...(validate === undefined || calls.length !== 0 ? {} : { json: parseModelJson(output, validate) }),
          };
          if (
            binding.credential.kind === 'api-key' &&
            exposesCredential([normalized.json, normalized.toolCalls], binding.credential.value)
          ) {
            throw new ModelFailure('credential-exposure');
          }
          if (performance.now() >= deadline) throw new ModelFailure('timeout');
          return normalized;
        } catch (error) {
          const failure =
            deadline !== undefined && performance.now() >= deadline ? new ModelFailure('timeout') : modelFailure(error);
          throw observedUsage === undefined
            ? failure
            : new ModelFailure(failure.code, failure.status, {
                usage: observedUsage,
                ...(observedFinish === undefined ? {} : { nativeFinish: observedFinish }),
              });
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
