import { Struct } from 'effect';
import { conversationLimits, conversationRequest } from '../model-runtime/conversation.fixture.ts';
import { fixtureBinding } from '../model-runtime/model.fixture.ts';
import type { ConversationRequest } from '../model-runtime/types.ts';

export function localConfiguration(baseURL = 'http://127.0.0.1:1/v1') {
  const binding = fixtureBinding(baseURL);
  const request = conversationRequest();
  const limits = Struct.renameKeys(request.limits, {
    timeoutMs: 'timeout',
    maxRequestBytes: 'maxRequest',
    maxResponseBytes: 'maxResponse',
    toolTimeoutMs: 'toolTimeout',
    maxToolResultBytes: 'maxToolResult',
  });
  const controls: Pick<ConversationRequest, 'maxOutputTokens' | 'reasoning' | 'temperature'> & {
    limits: typeof limits;
  } = {
    maxOutputTokens: request.maxOutputTokens,
    limits,
  };
  return {
    version: 1,
    profile: 'local',
    model: { ...binding, credential: { kind: 'api-key', reference: 'SELECTED_MODEL_KEY' }, controls },
    run: {
      ...Struct.renameKeys(conversationLimits, {
        timeoutMs: 'timeout',
        maxRequestBytes: 'maxRequest',
        maxResponseBytes: 'maxResponse',
        maxConversationBytes: 'maxConversation',
      }),
      maxModelCalls: 20,
      maxToolCalls: 20,
      maxOutputTokens: 2000,
    },
    review: { findingScope: 'defects', concurrency: 1, maxAttempts: 2, timeoutIncrement: 100 },
    mcp: [],
    warmup: { components: {}, indexing: { mode: 'disabled' } },
  };
}
