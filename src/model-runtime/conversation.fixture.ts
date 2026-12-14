import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { RunBudget } from '../application/budget.ts';
import { McpClient } from '../mcp/client.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import type { ConversationContext } from './conversation.ts';
import { OpenAiDriver } from './drivers/openai.ts';
import type { ConversationRequest } from './types.ts';

export const conversationLimits = {
  timeoutMs: 10_000,
  maxModelCalls: 5,
  maxToolCalls: 5,
  maxOutputTokens: 1_000,
  maxRequestBytes: 1_000_000,
  maxResponseBytes: 1_000_000,
  maxConversationBytes: 500_000,
};
export function conversationRequest(): ConversationRequest {
  return {
    version: 1,
    messages: [{ role: 'user', content: 'Return a synthetic candidate.' }],
    tools: [],
    output: {
      mode: 'portable-json',
      name: 'candidate',
      schema: {
        type: 'object',
        properties: { answer: { type: 'string' } },
        required: ['answer'],
        additionalProperties: false,
      },
    },
    maxOutputTokens: 100,
    limits: {
      timeoutMs: 2_000,
      maxRequestBytes: 200_000,
      maxResponseBytes: 200_000,
      toolTimeoutMs: 2_000,
      maxToolResultBytes: 20_000,
    },
  };
}
export async function conversationContext(): Promise<{ context: ConversationContext; close: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), 'redline-conversation-'));
  const reviewDirectory = join(root, 'review');
  const sourceDirectory = join(root, 'source');
  await Promise.all([mkdir(reviewDirectory), mkdir(sourceDirectory)]);
  return {
    context: {
      driver: new OpenAiDriver(),
      tools: new ToolDispatcher(),
      budget: Effect.runSync(RunBudget.make(conversationLimits)),
      toolContext: {
        capture: { reviewDirectory, sourceDirectory, dispose: () => rm(root, { recursive: true, force: true }) },
        mcp: new McpClient({ profile: 'local' }),
        sessions: new Map(),
      },
    },
    close: () => rm(root, { recursive: true, force: true }),
  };
}
