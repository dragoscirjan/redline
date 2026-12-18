import { Effect, Exit, Option, type Scope } from 'effect';
import { BudgetFailure, type RunBudget, type ToolAllowance } from '../application/budget.ts';
import { McpFailure } from '../mcp/contracts.ts';
import type { ToolDispatcher, ToolExecutionContext } from '../mcp/tools.ts';
import { json, parseModelBinding, parseModelRequest } from './contracts.ts';
import { prepareConversation } from './conversation/contracts.ts';
import {
  ConversationFailure,
  ModelFailure,
  TOOL_FAILURE_CODES,
  type ConversationCheckpoint,
  type ConversationToolRoute,
  type ConversationRequest,
  type ConversationResult,
  type ModelDriver,
  type ModelMessage,
  type ModelResponse,
  type ResolvedModelBinding,
} from './types.ts';

export interface ConversationContext {
  readonly driver: ModelDriver;
  readonly tools: Pick<ToolDispatcher, 'call'>;
  readonly toolContext: ToolExecutionContext;
  readonly budget: RunBudget;
  readonly toolAllowance?: ToolAllowance;
  readonly onCheckpoint?: (checkpoint: ConversationCheckpoint) => void;
  readonly onModelRequest?: () => void;
  readonly onModelObservation?: (observation: {
    readonly usage: ModelResponse['usage'] | null;
    readonly nativeFinish: string | null;
  }) => void;
}

function toolFailure(error: unknown, alias: string, route: ConversationToolRoute): ConversationFailure {
  const code = error instanceof McpFailure ? TOOL_FAILURE_CODES.find((code) => code === error.code) : undefined;
  // Only application-generated aliases cross the diagnostic boundary, never configured connection/tool names.
  const name =
    route.kind === 'capture' ? `capture_${route.name}` : /^mcp_\d{1,2}_\d{1,3}$/u.test(alias) ? alias : 'mcp';
  const correctable =
    route.kind === 'capture' &&
    [
      'invalid-input',
      'invalid-line-range',
      'invalid-path',
      'invalid-file-id',
      'invalid-query',
      'source-not-captured',
    ].includes(code ?? '');
  return new ConversationFailure('tool', { name, code: code ?? 'operation-failed' }, correctable);
}

/** Execute one binding-local model/tool conversation with the caller's trusted tools and budget. */
export interface ConversationRunner {
  run(
    binding: ResolvedModelBinding,
    request: ConversationRequest,
    context: ConversationContext,
  ): Effect.Effect<ConversationResult, Error, Scope.Scope>;
}

export class ModelConversation implements ConversationRunner {
  run(
    binding: ResolvedModelBinding,
    request: ConversationRequest,
    context: ConversationContext,
  ): Effect.Effect<ConversationResult, Error, Scope.Scope> {
    const execute = Effect.gen(function* () {
      const prepared = yield* Effect.try({
        try: () => prepareConversation(request, context.toolContext),
        catch: () => new ConversationFailure('invalid-request'),
      });
      const selected = yield* Effect.try({
        try: () => parseModelBinding(binding),
        catch: () => new ModelFailure('invalid-binding'),
      });
      let modelRequest = prepared.modelRequest;
      let turns = 0;
      let toolCalls = 0;
      let toolErrors = 0;
      while (true) {
        const bytes = Buffer.byteLength(JSON.stringify(modelRequest));
        const reservation = yield* context.budget.reserve({
          kind: 'model',
          outputTokens: modelRequest.maxOutputTokens,
          requestBytes: bytes,
          conversationBytes: bytes,
        });
        try {
          context.onModelRequest?.();
        } catch {
          // Diagnostic observers cannot interrupt owned request accounting.
        }
        const response = yield* context.driver.generate(selected, modelRequest).pipe(
          Effect.onExit((exit) => {
            const failure = Option.getOrUndefined(Exit.findErrorOption(exit));
            try {
              context.onModelObservation?.({
                usage: Exit.isSuccess(exit)
                  ? exit.value.usage
                  : failure instanceof ModelFailure
                    ? (failure.usage ?? null)
                    : null,
                nativeFinish: Exit.isSuccess(exit)
                  ? exit.value.nativeFinish
                  : failure instanceof ModelFailure
                    ? (failure.nativeFinish ?? null)
                    : null,
              });
            } catch {
              // Observers have no authority to prevent settlement of owned reservations.
            }
            if (Exit.isSuccess(exit))
              return context.budget.record({
                reservation,
                responseBytes: Buffer.byteLength(JSON.stringify(exit.value)),
                usage: exit.value.usage,
              });
            const error = Option.getOrUndefined(Exit.findErrorOption(exit));
            return context.budget.record({
              reservation,
              responseBytes: error instanceof ModelFailure ? (error.recovery()?.responseBytes ?? 0) : 0,
              ...(error instanceof ModelFailure && error.usage !== undefined ? { usage: error.usage } : {}),
            });
          }),
          Effect.catch((error) =>
            Effect.gen(function* () {
              if (error instanceof ModelFailure) {
                const recovery = error.recovery();
                if (recovery !== undefined) {
                  yield* context.budget.check(bytes + recovery.responseBytes);
                  context.onCheckpoint?.(recovery);
                }
              }
              return yield* Effect.fail(
                error instanceof ModelFailure || error instanceof BudgetFailure
                  ? error
                  : new ConversationFailure('model'),
              );
            }),
          ),
        );
        turns++;
        const responseBytes = Buffer.byteLength(JSON.stringify(response));
        yield* context.budget.check(bytes + responseBytes);
        if (response.finish === 'stop') {
          if (response.json === undefined) return yield* Effect.fail(new ConversationFailure('invalid-response'));
          context.onCheckpoint?.({ continuation: response.continuation, messages: [] });
          return {
            version: 1 as const,
            kind: 'candidate' as const,
            candidate: response.json,
            bindingId: response.bindingId,
            model: response.model,
            nativeFinish: response.nativeFinish,
            turns,
            toolCalls,
            toolErrors,
            requiredCapabilityFailure: context.toolContext.mcp.readiness().requiredCapabilityFailure,
            budget: yield* context.budget.snapshot(),
          };
        }
        const messages: ModelMessage[] = [];
        for (const [index, call] of response.toolCalls.entries()) {
          const route = prepared.routes.get(call.name);
          if (route === undefined) return yield* Effect.fail(new ConversationFailure('invalid-response'));
          const dispatch = { ...route, arguments: call.arguments };
          const reservation = yield* context.budget.reserve(
            {
              kind: 'tool',
              outputTokens: 0,
              requestBytes: Buffer.byteLength(JSON.stringify(dispatch)),
              conversationBytes: bytes,
            },
            context.toolAllowance,
          );
          let correction: ConversationFailure | undefined;
          const content = yield* Effect.scoped(context.tools.call(dispatch, context.toolContext)).pipe(
            Effect.mapError((error) => (error instanceof BudgetFailure ? error : toolFailure(error, call.name, route))),
            Effect.catch((error) => {
              if (!(error instanceof ConversationFailure) || !error.correctable) return Effect.fail(error);
              correction = error;
              return Effect.succeed({
                status: 'tool-error' as const,
                content: { code: error.tool?.code },
                redacted: false,
              });
            }),
            Effect.flatMap((result) =>
              Effect.try({
                try: () => {
                  if (result.status === 'tool-error') toolErrors++;
                  return JSON.stringify(json(result, 'invalid-response'));
                },
                catch: () => new ConversationFailure('invalid-response'),
              }),
            ),

            Effect.onExit((exit) =>
              context.budget.record({
                reservation,
                responseBytes: Exit.isSuccess(exit) ? Buffer.byteLength(exit.value) : 0,
              }),
            ),
          );
          toolCalls++;
          yield* context.budget.check();
          messages.push({ role: 'tool' as const, callId: call.id, content });
          if (correction !== undefined) {
            // Every pending native call needs a result, but do not execute the rest of a rejected batch.
            for (const pending of response.toolCalls.slice(index + 1))
              messages.push({
                role: 'tool',
                callId: pending.id,
                content: '{"status":"tool-error","code":"not-executed"}',
              });
            yield* context.budget.check(bytes + responseBytes + Buffer.byteLength(JSON.stringify(messages)));
            context.onCheckpoint?.({ continuation: response.continuation, messages });
            return yield* Effect.fail(correction);
          }
          yield* context.budget.check(bytes + responseBytes + Buffer.byteLength(JSON.stringify(messages)));
        }
        modelRequest = yield* Effect.try({
          try: () => parseModelRequest({ ...modelRequest, continuation: response.continuation, messages }),
          catch: () => new ConversationFailure('invalid-response'),
        });
      }
    });
    return Effect.gen(function* () {
      yield* context.budget.check();
      const snapshot = yield* context.budget.snapshot();
      return yield* execute.pipe(
        Effect.timeoutOrElse({
          duration: snapshot.remainingMs,
          orElse: () => Effect.fail(new BudgetFailure('deadline')),
        }),
      );
    }).pipe(Effect.onInterrupt(() => context.budget.cancel()));
  }
}
