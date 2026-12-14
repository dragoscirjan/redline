import { Effect, type Scope } from 'effect';
import type { CapturedRevision } from '../revision-source/types.ts';
import type { CapturedToolCall } from './captured-source.ts';
import type { McpClient } from './client.ts';
import { McpFailure, failure, keys, name, record, type McpSession, type McpToolResult } from './contracts.ts';

export type ReviewToolCall =
  | { readonly kind: 'capture'; readonly name: CapturedToolCall['name']; readonly arguments: unknown }
  | { readonly kind: 'mcp'; readonly connectionId: string; readonly name: string; readonly arguments: unknown };
export type ReviewToolResult = McpToolResult;

/** Sessions and capture are injected by trusted application code, never selected from reviewed content. */
export interface ToolExecutionContext {
  readonly capture: CapturedRevision;
  readonly mcp: McpClient;
  readonly sessions: ReadonlyMap<string, McpSession>;
}
export class ToolDispatcher {
  call(request: ReviewToolCall, context: ToolExecutionContext): Effect.Effect<ReviewToolResult, Error, Scope.Scope> {
    return Effect.gen(function* () {
      const input = yield* Effect.try({ try: () => record(request), catch: failure });
      yield* Effect.try({
        try: () =>
          keys(
            input,
            input.kind === 'capture' ? ['kind', 'name', 'arguments'] : ['kind', 'connectionId', 'name', 'arguments'],
          ),
        catch: failure,
      });
      if (input.kind === 'capture') {
        if (typeof input.name !== 'string' || !['list_files', 'read_file', 'search', 'read_diff'].includes(input.name))
          return yield* Effect.fail(new McpFailure('unknown-captured-tool'));
        // The checked discriminant and tool name establish this public union; each tool validates its own arguments.
        return {
          kind: 'capture' as const,
          call: { name: input.name as CapturedToolCall['name'], arguments: input.arguments },
        };
      }
      if (input.kind !== 'mcp') return yield* Effect.fail(new McpFailure('unknown-tool-kind'));
      const connectionId = yield* Effect.try({ try: () => name(input.connectionId), catch: failure });
      const session = context.sessions.get(connectionId);
      if (session === undefined) return yield* Effect.fail(new McpFailure('unknown-connection'));
      const toolName = yield* Effect.try({ try: () => name(input.name), catch: failure });
      return { kind: 'mcp' as const, session, call: { name: toolName, arguments: input.arguments } };
    }).pipe(
      Effect.flatMap((selected) =>
        selected.kind === 'capture'
          ? context.mcp.callCapturedTool(context.capture, selected.call)
          : context.mcp.callTool(selected.session, selected.call),
      ),
    );
  }
}
