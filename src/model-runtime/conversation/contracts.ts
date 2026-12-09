import { name } from '../../mcp/contracts.ts';
import type { ToolExecutionContext } from '../../mcp/tools.ts';
import { integer, json, keys, object, parseModelRequest } from '../contracts.ts';
import { ConversationFailure, type ConversationToolRoute, type ModelRequest } from '../types.ts';

export interface PreparedConversation {
  readonly modelRequest: ModelRequest;
  readonly routes: ReadonlyMap<string, ConversationToolRoute>;
}

/** Snapshot trusted controls once; model names can only select these already-authorized routes. */
export function prepareConversation(value: unknown, context: ToolExecutionContext): PreparedConversation {
  try {
    const code = 'invalid-request';
    const input = object(json(value, code), code);
    keys(
      input,
      [
        'version',
        'messages',
        'tools',
        'output',
        'maxOutputTokens',
        'limits',
        'reasoning',
        'temperature',
        'continuation',
      ],
      code,
      ['version', 'messages', 'tools', 'output', 'maxOutputTokens', 'limits'],
    );
    if (input.version !== 1 || !Array.isArray(input.tools)) throw new ConversationFailure(code);
    const limits = object(input.limits, code);
    keys(limits, ['timeoutMs', 'maxRequestBytes', 'maxResponseBytes', 'toolTimeoutMs', 'maxToolResultBytes'], code, [
      'timeoutMs',
      'maxRequestBytes',
      'maxResponseBytes',
    ]);
    for (const key of ['toolTimeoutMs', 'maxToolResultBytes']) {
      if (limits[key] !== undefined) integer(limits[key], code, Number.MAX_SAFE_INTEGER);
    }
    const routes: Map<string, ConversationToolRoute> = new Map();
    const tools = input.tools.map((value) => {
      const tool = object(value, code);
      keys(tool, ['definition', 'route'], code);
      const definition = object(tool.definition, code);
      const route = object(tool.route, code);
      let selected: ConversationToolRoute;
      if (route.kind === 'capture') {
        keys(route, ['kind', 'name'], code);
        const captured = ['list_files', 'read_file', 'search', 'read_diff'] as const;
        const found = captured.find((candidate) => candidate === route.name);
        if (found === undefined) throw new ConversationFailure(code);
        selected = { kind: 'capture', name: found };
      } else {
        keys(route, ['kind', 'connectionId', 'name'], code);
        if (route.kind !== 'mcp') throw new ConversationFailure(code);
        const connectionId = name(route.connectionId);
        if (!context.sessions.has(connectionId)) throw new ConversationFailure(code);
        selected = { kind: 'mcp', connectionId, name: name(route.name) };
      }
      if (typeof definition.name !== 'string') throw new ConversationFailure(code);
      routes.set(definition.name, selected);
      return definition;
    });
    const modelRequest = parseModelRequest({
      messages: input.messages,
      tools,
      output: input.output,
      maxOutputTokens: input.maxOutputTokens,
      limits: {
        timeoutMs: limits.timeoutMs,
        maxRequestBytes: limits.maxRequestBytes,
        maxResponseBytes: limits.maxResponseBytes,
      },
      ...(input.continuation === undefined ? {} : { continuation: input.continuation }),
      ...(input.reasoning === undefined ? {} : { reasoning: input.reasoning }),
      ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
    });
    if (
      modelRequest.output.mode === 'text' ||
      (modelRequest.continuation === undefined && modelRequest.messages.some((message) => message.role === 'tool'))
    )
      throw new ConversationFailure(code);
    return { modelRequest, routes };
  } catch {
    throw new ConversationFailure('invalid-request');
  }
}
