import { Effect } from 'effect';
import { expect, it, vi } from 'vitest';
import { RunBudget } from './budget.ts';

const limits = {
  timeoutMs: 10_000,
  maxModelCalls: 2,
  maxToolCalls: 2,
  maxOutputTokens: 100,
  maxRequestBytes: 10_000,
  maxResponseBytes: 10_000,
  maxConversationBytes: 10_000,
};

it('reserves model attempts before dispatch and does not reset a shared allowance', async () => {
  const budget = new RunBudget(limits);
  await Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 }));
  await expect(
    Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 })),
  ).rejects.toThrow('Budget output-tokens');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ modelCalls: 1, reservedOutputTokens: 60 });
});

it('refunds known unused output tokens but keeps missing usage unknown and fully reserved', async () => {
  const budget = new RunBudget(limits);
  const first = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 }),
  );
  await Effect.runPromise(
    budget.record({
      reservation: first,
      responseBytes: 20,
      usage: {
        inputTokens: 7,
        outputTokens: 10,
        totalTokens: 17,
        cachedInputTokens: null,
        reasoningTokens: null,
      },
    }),
  );
  const second = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 }),
  );
  await Effect.runPromise(budget.record({ reservation: second, responseBytes: 20 }));
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({
    modelCalls: 2,
    reservedOutputTokens: 70,
    requestBytes: 20,
    responseBytes: 40,
    usage: { inputTokens: null, outputTokens: null, totalTokens: null, cachedInputTokens: null, reasoningTokens: null },
    unknownModelCalls: 1,
    cost: null,
  });
  await expect(Effect.runPromise(budget.record({ reservation: first, responseBytes: 20 }))).rejects.toThrow(
    'Budget invalid-reservation',
  );
});

it('rejects invalid limits and reservations without granting negative or nonfinite allowances', async () => {
  expect(() => new RunBudget({ ...limits, maxOutputTokens: Number.NaN })).toThrow('Budget invalid-limits');
  const budget = new RunBudget(limits);
  await expect(
    Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: -1, requestBytes: 0, conversationBytes: 0 })),
  ).rejects.toThrow('Budget invalid-usage');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ modelCalls: 0, reservedOutputTokens: 0 });
});

it('rejects hidden limit fields instead of losing them during its trusted-input snapshot', () => {
  const hidden = { ...limits };
  Object.defineProperty(hidden, 'maxOutputTokens', { value: 1, enumerable: false });
  expect(() => new RunBudget(hidden)).toThrow('Budget invalid-limits');
});

it('retains observed output overrun accounting and fails the operation rather than granting extra tokens', async () => {
  const budget = new RunBudget(limits);
  const reservation = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: 10, requestBytes: 10, conversationBytes: 10 }),
  );
  await expect(
    Effect.runPromise(
      budget.record({
        reservation,
        responseBytes: 20,
        usage: {
          inputTokens: 7,
          outputTokens: 11,
          totalTokens: 18,
          cachedInputTokens: null,
          reasoningTokens: null,
        },
      }),
    ),
  ).rejects.toThrow('Budget output-tokens');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({
    reservedOutputTokens: 11,
    usage: { outputTokens: 11 },
  });
});

it('bounds accumulated conversation state between calls, not only the next request', async () => {
  const budget = new RunBudget(limits);
  await Effect.runPromise(budget.check(1_000));
  await expect(Effect.runPromise(budget.check(10_001))).rejects.toThrow('Budget conversation-bytes');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ peakConversationBytes: 10_001 });
});

it('uses the original monotonic deadline and preserves cancellation across callers', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    const budget = new RunBudget(limits);
    clock.mockReturnValue(10_101);
    await expect(Effect.runPromise(budget.check())).rejects.toThrow('Budget deadline');
    const cancelled = new RunBudget(limits);
    await Effect.runPromise(cancelled.cancel());
    await expect(Effect.runPromise(cancelled.check())).rejects.toThrow('Budget cancelled');
    expect(await Effect.runPromise(cancelled.snapshot())).toMatchObject({ cancelled: true });
  } finally {
    clock.mockRestore();
  }
});
