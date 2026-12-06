import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import type { ResponseInputItem, ResponseReasoningItem } from 'openai/resources/responses/responses';
import { integer, json, jsonObject, keys, object, text, toolName } from '../../contracts.ts';
import { atResponsePath } from '../../rejection.ts';
import { ModelFailure, type ModelFailureCode, type ModelRejection } from '../../types.ts';

function invalid(code: ModelFailureCode, subcode: ModelRejection['subcode']): never {
  throw new ModelFailure(code, undefined, code === 'invalid-response' ? { rejection: { subcode } } : undefined);
}
function array(value: unknown, code: ModelFailureCode): unknown[] {
  if (!Array.isArray(value)) invalid(code, 'native-type');
  if (value.length > 256) invalid(code, 'native-limit');
  return value;
}
function body(value: unknown, code: ModelFailureCode): string {
  if (typeof value !== 'string') invalid(code, 'native-type');
  if (Buffer.byteLength(value) > 1_048_576) invalid(code, 'native-limit');
  return value;
}
function id(value: unknown, code: ModelFailureCode): string {
  const result = text(value, code, 256);
  if (!result) invalid(code, 'native-value');
  return result;
}
export function history(state: string): unknown[] {
  try {
    return array(json(JSON.parse(state), 'invalid-request'), 'invalid-request');
  } catch {
    throw new ModelFailure('invalid-request');
  }
}
function chatReasoningDetails(value: unknown, code: ModelFailureCode, path: string) {
  return array(json(value, code), code).map((value, index) => {
    const at = <T>(field: string, operation: () => T) => atResponsePath(`${path}/${index}${field}`, operation);
    const detail = at('', () => object(value, code));
    const content =
      detail.type === 'reasoning.text'
        ? 'text'
        : detail.type === 'reasoning.summary'
          ? 'summary'
          : detail.type === 'reasoning.encrypted'
            ? 'data'
            : undefined;
    if (content === undefined) return at('/type', () => invalid(code, 'native-value'));
    at('', () =>
      keys(detail, ['type', content, 'id', 'format', 'index', ...(content === 'text' ? ['signature'] : [])], code, [
        'type',
        content,
      ]),
    );
    at(`/${content}`, () => body(detail[content], code));
    if (detail.id != null) at('/id', () => id(detail.id, code));
    if (detail.format != null) at('/format', () => text(detail.format, code, 128));
    if (detail.index !== undefined) at('/index', () => integer(detail.index, code, Number.MAX_SAFE_INTEGER, 0));
    if (detail.signature != null) at('/signature', () => body(detail.signature, code));
    // Opaque provider state is preserved in binding-local history, never treated as review evidence.
    return jsonObject(detail, code);
  });
}

export function chatMessage(value: unknown, code: ModelFailureCode, path = ''): ChatCompletionMessageParam {
  const at = <T>(field: string, operation: () => T) => atResponsePath(`${path}/${field}`, operation);
  const item = object(value, code);
  if (item.role === 'tool') {
    keys(item, ['role', 'content', 'tool_call_id'], code);
    return { role: 'tool', content: body(item.content, code), tool_call_id: id(item.tool_call_id, code) };
  }
  if (item.role === 'system' || item.role === 'user') {
    keys(item, ['role', 'content'], code);
    return { role: item.role, content: body(item.content, code) };
  }
  if (item.role !== 'assistant') throw new ModelFailure(code);
  keys(
    item,
    [
      'role',
      'content',
      'tool_calls',
      'reasoning_content',
      'reasoning',
      'reasoning_details',
      'refusal',
      'annotations',
      'audio',
      'function_call',
    ],
    code,
    ['role', 'content'],
  );
  if (item.refusal) throw new ModelFailure('refusal');
  if (
    item.audio != null ||
    item.function_call != null ||
    (item.annotations !== undefined && array(item.annotations, code).length !== 0)
  )
    invalid(code, 'native-value');
  const calls: NonNullable<ChatCompletionAssistantMessageParam['tool_calls']> =
    item.tool_calls === undefined
      ? []
      : at('tool_calls', () => array(item.tool_calls, code)).map((value, index) =>
          at(`tool_calls/${index}`, () => {
            const call = object(value, code);
            keys(call, ['id', 'type', 'function', 'index'], code, ['id', 'type', 'function']);
            // OpenRouter can include output-only assembly indices on non-streaming calls.
            // Validate and discard this metadata; the original call ID owns routing and continuation.
            if (call.index !== undefined) at(`tool_calls/${index}/index`, () => integer(call.index, code, 255, 0));
            if (call.type !== 'function') at(`tool_calls/${index}/type`, () => invalid(code, 'native-value'));
            const fn = at(`tool_calls/${index}/function`, () => object(call.function, code));
            at(`tool_calls/${index}/function`, () => keys(fn, ['name', 'arguments'], code));
            return {
              type: 'function',
              id: at(`tool_calls/${index}/id`, () => id(call.id, code)),
              function: {
                name: at(`tool_calls/${index}/function/name`, () => toolName(fn.name, code)),
                arguments: at(`tool_calls/${index}/function/arguments`, () => body(fn.arguments, code)),
              },
            };
          }),
        );
  if (item.content !== null && typeof item.content !== 'string')
    return at('content', () => invalid(code, 'native-type'));
  if (item.content === null && calls.length === 0) at('content', () => invalid(code, 'native-value'));
  return {
    role: 'assistant',
    content: item.content,
    ...(calls.length === 0 ? {} : { tool_calls: calls }),
    ...(item.reasoning_content == null
      ? {}
      : { reasoning_content: at('reasoning_content', () => body(item.reasoning_content, code)) }),
    ...(item.reasoning === undefined
      ? {}
      : { reasoning: item.reasoning === null ? null : at('reasoning', () => body(item.reasoning, code)) }),
    ...(item.reasoning_details === undefined
      ? {}
      : {
          reasoning_details:
            item.reasoning_details === null
              ? null
              : at('reasoning_details', () =>
                  chatReasoningDetails(item.reasoning_details, code, `${path}/reasoning_details`),
                ),
        }),
  };
}

export function responseItem(value: unknown, code: ModelFailureCode, path = ''): ResponseInputItem {
  const at = <T>(field: string, operation: () => T) => atResponsePath(`${path}/${field}`, operation);
  const item = object(value, code);
  if (item.type === undefined && (item.role === 'system' || item.role === 'user' || item.role === 'assistant')) {
    keys(item, ['role', 'content'], code);
    return { role: item.role, content: body(item.content, code) };
  }
  if (item.type === 'function_call_output') {
    keys(item, ['type', 'call_id', 'output'], code);
    return { type: 'function_call_output', call_id: id(item.call_id, code), output: body(item.output, code) };
  }
  if (item.type === 'function_call') {
    keys(item, ['type', 'call_id', 'name', 'arguments', 'id', 'status', 'async', 'caller', 'namespace'], code, [
      'type',
      'call_id',
      'name',
      'arguments',
    ]);
    if (item.status !== undefined && item.status !== 'completed') throw new ModelFailure('incomplete');
    if (item.async !== undefined && item.async !== false) at('async', () => invalid(code, 'native-value'));
    if (item.namespace !== undefined) at('namespace', () => invalid(code, 'native-value'));
    if (item.caller != null)
      at('caller', () => {
        const caller = object(item.caller, code);
        keys(caller, ['type'], code);
        if (caller.type !== 'direct') at('caller/type', () => invalid(code, 'native-value'));
      });
    return {
      type: 'function_call',
      call_id: at('call_id', () => id(item.call_id, code)),
      name: at('name', () => toolName(item.name, code)),
      arguments: at('arguments', () => body(item.arguments, code)),
      ...(item.id === undefined ? {} : { id: at('id', () => id(item.id, code)) }),
      ...(item.status === undefined ? {} : { status: 'completed' }),
      ...(item.async === undefined ? {} : { async: false }),
      ...(item.caller === undefined ? {} : { caller: item.caller === null ? null : { type: 'direct' as const } }),
    };
  }
  if (item.type === 'reasoning') {
    keys(item, ['type', 'id', 'summary', 'content', 'encrypted_content', 'status'], code, ['type', 'id', 'summary']);
    if (item.status !== undefined && item.status !== 'completed') throw new ModelFailure('incomplete');
    const summary: ResponseReasoningItem['summary'] = at('summary', () => array(item.summary, code)).map(
      (value, index) =>
        at(`summary/${index}`, () => {
          const part = object(value, code);
          keys(part, ['type', 'text'], code);
          if (part.type !== 'summary_text') at(`summary/${index}/type`, () => invalid(code, 'native-value'));
          return { type: 'summary_text' as const, text: at(`summary/${index}/text`, () => body(part.text, code)) };
        }),
    );
    const content: NonNullable<ResponseReasoningItem['content']> =
      item.content === undefined
        ? []
        : at('content', () => array(item.content, code)).map((value, index) =>
            at(`content/${index}`, () => {
              const part = object(value, code);
              keys(part, ['type', 'text'], code);
              if (part.type !== 'reasoning_text') at(`content/${index}/type`, () => invalid(code, 'native-value'));
              return {
                type: 'reasoning_text' as const,
                text: at(`content/${index}/text`, () => body(part.text, code)),
              };
            }),
          );
    return {
      type: 'reasoning',
      id: at('id', () => id(item.id, code)),
      summary,
      ...(item.content === undefined ? {} : { content }),
      ...(item.status === undefined ? {} : { status: 'completed' }),
      ...(item.encrypted_content === undefined
        ? {}
        : {
            encrypted_content:
              item.encrypted_content === null
                ? null
                : at('encrypted_content', () => body(item.encrypted_content, code)),
          }),
    };
  }
  if (item.type === 'message') {
    keys(item, ['type', 'id', 'role', 'content', 'status', 'phase'], code, ['type', 'id', 'role', 'content', 'status']);
    if (item.role !== 'assistant') at('role', () => invalid(code, 'native-value'));
    if (item.status !== 'completed') throw new ModelFailure('incomplete');
    if (item.phase !== undefined && item.phase !== null && item.phase !== 'commentary' && item.phase !== 'final_answer')
      return at('phase', () => invalid(code, 'native-value'));
    const content = at('content', () => array(item.content, code)).map((value, index) =>
      at(`content/${index}`, () => {
        const part = object(value, code);
        if (part.type === 'refusal') throw new ModelFailure('refusal');
        keys(part, ['type', 'text', 'annotations', 'logprobs'], code, ['type', 'text', 'annotations']);
        if (part.type !== 'output_text') at(`content/${index}/type`, () => invalid(code, 'native-value'));
        if (at(`content/${index}/annotations`, () => array(part.annotations, code)).length !== 0)
          at(`content/${index}/annotations`, () => invalid(code, 'native-value'));
        if (
          part.logprobs !== undefined &&
          at(`content/${index}/logprobs`, () => array(part.logprobs, code)).length !== 0
        )
          at(`content/${index}/logprobs`, () => invalid(code, 'native-value'));
        return {
          type: 'output_text' as const,
          text: at(`content/${index}/text`, () => body(part.text, code)),
          annotations: [],
          ...(part.logprobs === undefined ? {} : { logprobs: [] }),
        };
      }),
    );
    return {
      type: 'message',
      id: at('id', () => id(item.id, code)),
      role: 'assistant',
      status: 'completed',
      content,
      ...(item.phase === undefined ? {} : { phase: item.phase }),
    };
  }
  return at('type', () => invalid(code, 'native-value'));
}
