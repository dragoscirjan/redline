import { Effect, type Scope } from 'effect';
import { afterEach, expect, expectTypeOf, it } from 'vitest';
import { conversationContext, conversationRequest } from './conversation.fixture.ts';
import { ModelConversation, type ConversationRunner } from './conversation.ts';
import { wireFixture } from './drivers/openai/wire.fixture.ts';
import { fixtureBinding } from './model.fixture.ts';
import { PiDurableConversation } from './pi-durable.ts';
import type { ConversationRequest, ConversationResult } from './types.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

it.each([
  undefined,
  { ...conversationRequest(), version: 2 },
  { ...conversationRequest(), extra: true },
  { ...conversationRequest(), output: { mode: 'text' } },
  { ...conversationRequest(), limits: { ...conversationRequest().limits, toolTimeoutMs: 5000 } },
  {
    ...conversationRequest(),
    tools: [
      {
        definition: { name: 'read', description: '', parameters: { type: 'object' } },
        route: { kind: 'capture', name: 'execute' },
      },
    ],
  },
  {
    ...conversationRequest(),
    tools: [
      {
        definition: { name: 'read', description: '', parameters: { type: 'object' } },
        route: { kind: 'mcp', connectionId: 'absent', name: 'echo' },
      },
    ],
  },
])('rejects invalid conversation input before consuming a model attempt: %j', async (input) => {
  const fixture = await conversationContext();
  cleanup.push(fixture.close);
  const server = await wireFixture('chat');
  cleanup.push(server.close);
  await expect(
    Effect.runPromise(
      Effect.scoped(
        new ModelConversation().run(fixtureBinding(server.baseURL), input as ConversationRequest, fixture.context),
      ),
    ),
  ).rejects.toThrow('Conversation invalid-request');
  expect(await Effect.runPromise(fixture.context.budget.snapshot())).toMatchObject({ modelCalls: 0 });
  expect(server.requests).toHaveLength(0);
});

it('rejects invalid binding configuration before reserving a model attempt', async () => {
  const fixture = await conversationContext();
  cleanup.push(fixture.close);
  await expect(
    Effect.runPromise(
      Effect.scoped(
        new ModelConversation().run(
          { ...fixtureBinding(), baseURL: 'not-an-endpoint' },
          conversationRequest(),
          fixture.context,
        ),
      ),
    ),
  ).rejects.toThrow('Model invalid-binding');
  expect(await Effect.runPromise(fixture.context.budget.snapshot())).toMatchObject({ modelCalls: 0 });
});

it('keeps the Pi Durable executor explicitly unavailable through the same scoped contract', async () => {
  const runner: ConversationRunner = new PiDurableConversation();
  expectTypeOf(runner.run).returns.toEqualTypeOf<Effect.Effect<ConversationResult, Error, Scope.Scope>>();
  const fixture = await conversationContext();
  cleanup.push(fixture.close);
  await expect(
    Effect.runPromise(Effect.scoped(runner.run(fixtureBinding(), conversationRequest(), fixture.context))),
  ).rejects.toThrow('Not implemented: PiDurableConversation.run');
});
