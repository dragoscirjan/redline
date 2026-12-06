import { Effect, Exit, Option, type Scope } from 'effect';
import { BudgetFailure, type RunBudget } from '../application/budget.ts';
import type { ToolDispatcher, ToolExecutionContext } from '../mcp/tools.ts';
import { json, parseModelBinding, parseModelRequest } from './contracts.ts';
import { prepareConversation } from './conversation/contracts.ts';
import {
  ConversationFailure,
  ModelFailure,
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
  readonly onModelObservation?: (observation: {
    readonly usage: ModelResponse['usage'] | null;
    readonly nativeFinish: string | null;
  }) => void;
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
        const response = yield* context.driver.generate(selected, modelRequest).pipe(
          Effect.onExit((exit) => {
            const failure = Option.getOrUndefined(Exit.findErrorOption(exit));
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
            if (Exit.isSuccess(exit))
              return context.budget.record({
                reservation,
                responseBytes: Buffer.byteLength(JSON.stringify(exit.value)),
                usage: exit.value.usage,
              });
            const error = Option.getOrUndefined(Exit.findErrorOption(exit));
            return context.budget.record({
              reservation,
              responseBytes: 0,
              ...(error instanceof ModelFailure && error.usage !== undefined ? { usage: error.usage } : {}),
            });
          }),
          Effect.mapError((error) =>
            error instanceof ModelFailure || error instanceof BudgetFailure ? error : new ConversationFailure('model'),
          ),
        );
        turns++;
        const responseBytes = Buffer.byteLength(JSON.stringify(response));
        yield* context.budget.check(bytes + responseBytes);
        if (response.finish === 'stop') {
          if (response.json === undefined) return yield* Effect.fail(new ConversationFailure('invalid-response'));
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
        for (const call of response.toolCalls) {
          const route = prepared.routes.get(call.name);
          if (route === undefined) return yield* Effect.fail(new ConversationFailure('invalid-response'));
          const dispatch = { ...route, arguments: call.arguments };
          const reservation = yield* context.budget.reserve({
            kind: 'tool',
            outputTokens: 0,
            requestBytes: Buffer.byteLength(JSON.stringify(dispatch)),
            conversationBytes: bytes,
          });
          const content = yield* Effect.scoped(context.tools.call(dispatch, context.toolContext)).pipe(
            Effect.mapError(() => new ConversationFailure('tool')),
            Effect.flatMap((result) =>
              Effect.try({
                try: () => {
                  if (result.status === 'tool-error') toolErrors++;
                  return JSON.stringify(json(result, 'invalid-response'));
                },
                catch: () => new ConversationFailure('invalid-response'),
              }),
            ),
            Effect.timeoutOrElse({
              duration: prepared.toolTimeoutMs,
              orElse: () => Effect.fail(new ConversationFailure('tool-timeout')),
            }),
            Effect.onExit((exit) =>
              context.budget.record({
                reservation,
                responseBytes: Exit.isSuccess(exit) ? Buffer.byteLength(exit.value) : 0,
              }),
            ),
          );
          toolCalls++;
          yield* context.budget.check();
          if (Buffer.byteLength(content) > prepared.maxToolResultBytes)
            return yield* Effect.fail(new ConversationFailure('tool-result-bytes'));
          messages.push({ role: 'tool' as const, callId: call.id, content });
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
