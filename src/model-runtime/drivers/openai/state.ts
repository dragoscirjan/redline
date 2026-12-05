import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions';
import type { ResponseInputItem, ResponseReasoningItem } from 'openai/resources/responses/responses';
import { integer, json, jsonObject, keys, object, text, toolName } from '../../contracts.ts';
import { ModelFailure, type ModelFailureCode } from '../../types.ts';

function array(value: unknown, code: ModelFailureCode): unknown[] {
  if (!Array.isArray(value) || value.length > 256) throw new ModelFailure(code);
  return value;
}
function body(value: unknown, code: ModelFailureCode): string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 1_048_576) throw new ModelFailure(code);
  return value;
}
function id(value: unknown, code: ModelFailureCode): string {
  const result = text(value, code, 256);
  if (!result) throw new ModelFailure(code);
  return result;
}
export function history(state: string): unknown[] {
  try {
    return array(json(JSON.parse(state), 'invalid-request'), 'invalid-request');
  } catch {
    throw new ModelFailure('invalid-request');
  }
}
function chatReasoningDetails(value: unknown, code: ModelFailureCode) {
  return array(json(value, code), code).map((value) => {
    const detail = object(value, code);
    const content =
      detail.type === 'reasoning.text'
        ? 'text'
        : detail.type === 'reasoning.summary'
          ? 'summary'
          : detail.type === 'reasoning.encrypted'
            ? 'data'
            : undefined;
    if (content === undefined) throw new ModelFailure(code);
    keys(detail, ['type', content, 'id', 'format', 'index', ...(content === 'text' ? ['signature'] : [])], code, [
      'type',
      content,
    ]);
    body(detail[content], code);
    if (detail.id != null) id(detail.id, code);
    if (detail.format != null) text(detail.format, code, 128);
    if (detail.index !== undefined) integer(detail.index, code, Number.MAX_SAFE_INTEGER, 0);
    if (detail.signature != null) body(detail.signature, code);
    // Opaque provider state is preserved in binding-local history, never treated as review evidence.
    return jsonObject(detail, code);
  });
}

export function chatMessage(value: unknown, code: ModelFailureCode): ChatCompletionMessageParam {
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
    throw new ModelFailure(code);
  const calls: NonNullable<ChatCompletionAssistantMessageParam['tool_calls']> =
    item.tool_calls === undefined
      ? []
      : array(item.tool_calls, code).map((value) => {
          const call = object(value, code);
          keys(call, ['id', 'type', 'function'], code);
          if (call.type !== 'function') throw new ModelFailure(code);
          const fn = object(call.function, code);
          keys(fn, ['name', 'arguments'], code);
          return {
            type: 'function',
            id: id(call.id, code),
            function: { name: toolName(fn.name, code), arguments: body(fn.arguments, code) },
          };
        });
  if (item.content !== null && typeof item.content !== 'string') throw new ModelFailure(code);
  if (item.content === null && calls.length === 0) throw new ModelFailure(code);
  return {
    role: 'assistant',
    content: item.content,
    ...(calls.length === 0 ? {} : { tool_calls: calls }),
    ...(item.reasoning_content == null ? {} : { reasoning_content: body(item.reasoning_content, code) }),
    ...(item.reasoning === undefined ? {} : { reasoning: item.reasoning === null ? null : body(item.reasoning, code) }),
    ...(item.reasoning_details === undefined
      ? {}
      : {
          reasoning_details:
            item.reasoning_details === null ? null : chatReasoningDetails(item.reasoning_details, code),
        }),
  };
}

export function responseItem(value: unknown, code: ModelFailureCode): ResponseInputItem {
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
    if ((item.async !== undefined && item.async !== false) || item.namespace !== undefined)
      throw new ModelFailure(code);
    if (item.caller != null) {
      const caller = object(item.caller, code);
      keys(caller, ['type'], code);
      if (caller.type !== 'direct') throw new ModelFailure(code);
    }
    return {
      type: 'function_call',
      call_id: id(item.call_id, code),
      name: toolName(item.name, code),
      arguments: body(item.arguments, code),
      ...(item.id === undefined ? {} : { id: id(item.id, code) }),
      ...(item.status === undefined ? {} : { status: 'completed' }),
      ...(item.async === undefined ? {} : { async: false }),
      ...(item.caller === undefined ? {} : { caller: item.caller === null ? null : { type: 'direct' as const } }),
    };
  }
  if (item.type === 'reasoning') {
    keys(item, ['type', 'id', 'summary', 'content', 'encrypted_content', 'status'], code, ['type', 'id', 'summary']);
    if (item.status !== undefined && item.status !== 'completed') throw new ModelFailure('incomplete');
    const summary: ResponseReasoningItem['summary'] = array(item.summary, code).map((value) => {
      const part = object(value, code);
      keys(part, ['type', 'text'], code);
      if (part.type !== 'summary_text') throw new ModelFailure(code);
      return { type: 'summary_text', text: body(part.text, code) };
    });
    const content: NonNullable<ResponseReasoningItem['content']> =
      item.content === undefined
        ? []
        : array(item.content, code).map((value) => {
            const part = object(value, code);
            keys(part, ['type', 'text'], code);
            if (part.type !== 'reasoning_text') throw new ModelFailure(code);
            return { type: 'reasoning_text', text: body(part.text, code) };
          });
    return {
      type: 'reasoning',
      id: id(item.id, code),
      summary,
      ...(item.content === undefined ? {} : { content }),
      ...(item.status === undefined ? {} : { status: 'completed' }),
      ...(item.encrypted_content === undefined
        ? {}
        : { encrypted_content: item.encrypted_content === null ? null : body(item.encrypted_content, code) }),
    };
  }
  if (item.type === 'message') {
    keys(item, ['type', 'id', 'role', 'content', 'status', 'phase'], code, ['type', 'id', 'role', 'content', 'status']);
    if (item.role !== 'assistant') throw new ModelFailure(code);
    if (item.status !== 'completed') throw new ModelFailure('incomplete');
    if (item.phase !== undefined && item.phase !== null && item.phase !== 'commentary' && item.phase !== 'final_answer')
      throw new ModelFailure(code);
    const content = array(item.content, code).map((value) => {
      const part = object(value, code);
      if (part.type === 'refusal') throw new ModelFailure('refusal');
      keys(part, ['type', 'text', 'annotations', 'logprobs'], code, ['type', 'text', 'annotations']);
      if (
        part.type !== 'output_text' ||
        array(part.annotations, code).length !== 0 ||
        (part.logprobs !== undefined && array(part.logprobs, code).length !== 0)
      )
        throw new ModelFailure(code);
      return {
        type: 'output_text' as const,
        text: body(part.text, code),
        annotations: [],
        ...(part.logprobs === undefined ? {} : { logprobs: [] }),
      };
    });
    return {
      type: 'message',
      id: id(item.id, code),
      role: 'assistant',
      status: 'completed',
      content,
      ...(item.phase === undefined ? {} : { phase: item.phase }),
    };
  }
  throw new ModelFailure(code);
}
