import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect, type Scope } from 'effect';
import { afterEach, expect, expectTypeOf, it } from 'vitest';
import { RunBudget } from '../application/budget.ts';
import { McpClient } from '../mcp/client.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import { ModelConversation, type ConversationContext, type ConversationRunner } from './conversation.ts';
import { OpenAiDriver } from './drivers/openai.ts';
import { fixtureBinding } from './model.fixture.ts';
import { PiDurableConversation } from './pi-durable.ts';
import type { ConversationResult } from './types.ts';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixtureContext(): Promise<ConversationContext> {
  const root = await mkdtemp(join(tmpdir(), 'redline-conversation-'));
  roots.push(root);
  const reviewDirectory = join(root, 'review');
  const sourceDirectory = join(root, 'source');
  await Promise.all([mkdir(reviewDirectory), mkdir(sourceDirectory)]);
  return {
    driver: new OpenAiDriver(),
    tools: new ToolDispatcher(),
    budget: new RunBudget(),
    toolContext: {
      capture: { reviewDirectory, sourceDirectory, dispose: () => rm(root, { recursive: true, force: true }) },
      mcp: new McpClient({ profile: 'local' }),
      sessions: new Map(),
    },
  };
}

it('keeps the direct conversation scoped and explicitly unavailable through the shared contract', async () => {
  const runner: ConversationRunner = new ModelConversation();
  expectTypeOf(runner.run).returns.toEqualTypeOf<Effect.Effect<ConversationResult, Error, Scope.Scope>>();
  const operation = runner.run(fixtureBinding(), undefined, await fixtureContext());
  await expect(Effect.runPromise(Effect.scoped(operation))).rejects.toThrow('Not implemented: ModelConversation.run');
});

it('keeps the Pi Durable scaffold scoped and explicitly unavailable through the same contract', async () => {
  const runner: ConversationRunner = new PiDurableConversation();
  expectTypeOf(runner.run).returns.toEqualTypeOf<Effect.Effect<ConversationResult, Error, Scope.Scope>>();
  const operation = runner.run(fixtureBinding(), undefined, await fixtureContext());
  await expect(Effect.runPromise(Effect.scoped(operation))).rejects.toThrow(
    'Not implemented: PiDurableConversation.run',
  );
});
