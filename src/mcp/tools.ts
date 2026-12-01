import { Effect, Semaphore, type Scope } from 'effect';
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
  // MCP sessions are single-flight. File/model concurrency remains independently bounded.
  private readonly permit = Semaphore.makeUnsafe(1);
  call(request: ReviewToolCall, context: ToolExecutionContext): Effect.Effect<ReviewToolResult, Error, Scope.Scope> {
    return Effect.try({
      try: () => {
        const input = record(request);
        keys(
          input,
          input.kind === 'capture' ? ['kind', 'name', 'arguments'] : ['kind', 'connectionId', 'name', 'arguments'],
        );
        if (input.kind === 'capture') {
          if (
            typeof input.name !== 'string' ||
            !['list_files', 'read_file', 'search', 'read_diff'].includes(input.name)
          )
            throw new McpFailure('unknown-captured-tool');
          // The checked discriminant and tool name establish this public union; each tool validates its own arguments.
          return {
            kind: 'capture' as const,
            call: { name: input.name as CapturedToolCall['name'], arguments: input.arguments },
          };
        }
        if (input.kind !== 'mcp') throw new McpFailure('unknown-tool-kind');
        const session = context.sessions.get(name(input.connectionId));
        if (session === undefined) throw new McpFailure('unknown-connection');
        return { kind: 'mcp' as const, session, call: { name: name(input.name), arguments: input.arguments } };
      },
      catch: failure,
    }).pipe(
      Effect.flatMap((selected) =>
        selected.kind === 'capture'
          ? context.mcp.callCapturedTool(context.capture, selected.call)
          : context.mcp.callTool(selected.session, selected.call),
      ),
      this.permit.withPermits(1),
    );
  }
}
