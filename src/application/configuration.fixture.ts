import { conversationLimits, conversationRequest } from '../model-runtime/conversation.fixture.ts';
import { fixtureBinding } from '../model-runtime/model.fixture.ts';
import type { ConversationRequest } from '../model-runtime/types.ts';

export function localConfiguration(baseURL = 'http://127.0.0.1:1/v1') {
  const binding = fixtureBinding(baseURL);
  const request = conversationRequest();
  const controls: Pick<ConversationRequest, 'maxOutputTokens' | 'limits' | 'reasoning' | 'temperature'> = {
    maxOutputTokens: request.maxOutputTokens,
    limits: request.limits,
  };
  return {
    version: 1,
    profile: 'local',
    bindings: [{ ...binding, credential: { kind: 'api-key', reference: 'SELECTED_MODEL_KEY' }, controls }],
    roles: { warmup: binding.id, review: binding.id },
    run: { ...conversationLimits, maxModelCalls: 20, maxToolCalls: 20, maxOutputTokens: 2000 },
    review: { findingScope: 'defects', concurrency: 1, maxAttempts: 2, timeoutIncrementMs: 100 },
    mcp: [],
    warmup: { components: {}, indexing: { mode: 'disabled' } },
  };
}
