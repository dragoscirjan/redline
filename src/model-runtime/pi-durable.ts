import { Effect, type Scope } from 'effect';
import type { ConversationContext, ConversationRunner } from './conversation.ts';
import type { ConversationRequest, ConversationResult, ResolvedModelBinding } from './types.ts';

/** Planned custom-task executor, not a native model driver or an activated durable runtime. */
export class PiDurableConversation implements ConversationRunner {
  run(
    _binding: ResolvedModelBinding,
    _request: ConversationRequest,
    _context: ConversationContext,
  ): Effect.Effect<ConversationResult, Error, Scope.Scope> {
    // Checkpoint calls to the injected native driver and dispatcher only after redaction and budget admission.
    // Scheduling, resume-state schemas and the Effect cancellation bridge require accepted implementation contracts.
    return Effect.fail(new Error('Not implemented: PiDurableConversation.run'));
  }
}
