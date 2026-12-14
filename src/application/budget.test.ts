import { Effect, Result } from 'effect';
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

it('reports invalid limits through the typed factory failure channel', () => {
  const result = Effect.runSync(Effect.result(RunBudget.make({ ...limits, maxOutputTokens: Number.NaN })));
  expect(result).toMatchObject({ _tag: 'Failure', failure: { code: 'invalid-limits' } });
});

it('keeps lazy concurrent admission atomic and does not overspend a shared allowance', async () => {
  const budget = Effect.runSync(RunBudget.make({ ...limits, maxModelCalls: 1 }));
  const reserve = budget.reserve({ kind: 'model', outputTokens: 10, requestBytes: 1, conversationBytes: 1 });
  expect(Effect.runSync(budget.snapshot()).modelCalls).toBe(0);
  const results = await Effect.runPromise(
    Effect.forEach(Array.from({ length: 100 }), () => Effect.result(reserve), { concurrency: 'unbounded' }),
  );
  expect(results.filter(Result.isSuccess)).toHaveLength(1);
  expect(Effect.runSync(budget.snapshot())).toMatchObject({
    modelCalls: 1,
    reservedOutputTokens: 10,
    pendingModelCalls: 1,
  });
});

it('reserves model attempts before dispatch and does not reset a shared allowance', async () => {
  const budget = Effect.runSync(RunBudget.make(limits));
  await Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 }));
  await expect(
    Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: 60, requestBytes: 10, conversationBytes: 10 })),
  ).rejects.toThrow('Budget output-tokens');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ modelCalls: 1, reservedOutputTokens: 60 });
});

it('refunds known unused output tokens but keeps missing usage unknown and fully reserved', async () => {
  const budget = Effect.runSync(RunBudget.make(limits));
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
  expect(() => Effect.runSync(RunBudget.make({ ...limits, maxOutputTokens: Number.NaN }))).toThrow(
    'Budget invalid-limits',
  );
  const budget = Effect.runSync(RunBudget.make(limits));
  await expect(
    Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: -1, requestBytes: 0, conversationBytes: 0 })),
  ).rejects.toThrow('Budget invalid-usage');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ modelCalls: 0, reservedOutputTokens: 0 });
});

it('rejects hidden limit fields instead of losing them during its trusted-input snapshot', () => {
  const hidden = { ...limits };
  Object.defineProperty(hidden, 'maxOutputTokens', { value: 1, enumerable: false });
  expect(() => Effect.runSync(RunBudget.make(hidden))).toThrow('Budget invalid-limits');
});

it('retains observed output overrun accounting and fails the operation rather than granting extra tokens', async () => {
  const budget = Effect.runSync(RunBudget.make(limits));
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

it('rejects unrepresentable aggregate output accounting without rounding or admitting further work', async () => {
  const budget = Effect.runSync(
    RunBudget.make({ ...limits, maxOutputTokens: Number.MAX_SAFE_INTEGER, maxModelCalls: 3 }),
  );
  const first = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: Number.MAX_SAFE_INTEGER - 1, requestBytes: 0, conversationBytes: 0 }),
  );
  const second = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: 1, requestBytes: 0, conversationBytes: 0 }),
  );
  await Effect.runPromise(budget.record({ reservation: second, responseBytes: 0 }));
  await expect(
    Effect.runPromise(
      budget.record({
        reservation: first,
        responseBytes: 0,
        usage: {
          inputTokens: 0,
          outputTokens: Number.MAX_SAFE_INTEGER,
          totalTokens: Number.MAX_SAFE_INTEGER,
          cachedInputTokens: 0,
          reasoningTokens: 0,
        },
      }),
    ),
  ).rejects.toThrow('Budget invalid-usage');
  const snapshot = await Effect.runPromise(budget.snapshot());
  expect(snapshot.reservedOutputTokens).toBe(Number.MAX_SAFE_INTEGER);
  expect(Number.isSafeInteger(snapshot.reservedOutputTokens)).toBe(true);
  await expect(Effect.runPromise(budget.check())).rejects.toThrow('Budget invalid-usage');
});

it('refunds large reservations exactly and retains unknown usage at the safe integer boundary', async () => {
  const budget = Effect.runSync(
    RunBudget.make({ ...limits, maxOutputTokens: Number.MAX_SAFE_INTEGER, maxModelCalls: 3 }),
  );
  const first = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: Number.MAX_SAFE_INTEGER, requestBytes: 0, conversationBytes: 0 }),
  );
  await Effect.runPromise(
    budget.record({
      reservation: first,
      responseBytes: 0,
      usage: {
        inputTokens: 0,
        outputTokens: Number.MAX_SAFE_INTEGER - 1,
        totalTokens: Number.MAX_SAFE_INTEGER - 1,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
    }),
  );
  const second = await Effect.runPromise(
    budget.reserve({ kind: 'model', outputTokens: 1, requestBytes: 0, conversationBytes: 0 }),
  );
  await Effect.runPromise(budget.record({ reservation: second, responseBytes: 0 }));
  await expect(
    Effect.runPromise(budget.reserve({ kind: 'model', outputTokens: 1, requestBytes: 0, conversationBytes: 0 })),
  ).rejects.toThrow('Budget output-tokens');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({
    reservedOutputTokens: Number.MAX_SAFE_INTEGER,
    unknownModelCalls: 1,
    modelCalls: 2,
    pendingModelCalls: 0,
  });
});

it('rejects unrepresentable byte accounting without corrupting the last exact total', async () => {
  const budget = Effect.runSync(RunBudget.make({ ...limits, maxResponseBytes: Number.MAX_SAFE_INTEGER }));
  const first = await Effect.runPromise(
    budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 0, conversationBytes: 0 }),
  );
  await Effect.runPromise(budget.record({ reservation: first, responseBytes: Number.MAX_SAFE_INTEGER }));
  const second = await Effect.runPromise(
    budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 0, conversationBytes: 0 }),
  );
  await expect(Effect.runPromise(budget.record({ reservation: second, responseBytes: 1 }))).rejects.toThrow(
    'Budget invalid-usage',
  );
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ responseBytes: Number.MAX_SAFE_INTEGER });
  await expect(Effect.runPromise(budget.check())).rejects.toThrow('Budget invalid-usage');
});

it('atomically enforces an owner-selected large run allowance across concurrent callers', async () => {
  const budget = Effect.runSync(RunBudget.make({ ...limits, maxOutputTokens: 1000000001 }));
  const admitted = await Effect.runPromise(
    Effect.forEach(
      [1, 2],
      () =>
        budget.reserve({ kind: 'model', outputTokens: 600000000, requestBytes: 0, conversationBytes: 0 }).pipe(
          Effect.map(() => true),
          Effect.catch(() => Effect.succeed(false)),
        ),
      { concurrency: 'unbounded' },
    ),
  );
  expect(admitted.filter(Boolean)).toHaveLength(1);
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ reservedOutputTokens: 600000000, modelCalls: 1 });
});

it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid owner token counts without rounding: %s',
  (maxOutputTokens) => {
    expect(() => Effect.runSync(RunBudget.make({ ...limits, maxOutputTokens }))).toThrow('Budget invalid-limits');
  },
);

it('bounds accumulated conversation state between calls, not only the next request', async () => {
  const budget = Effect.runSync(RunBudget.make(limits));
  await Effect.runPromise(budget.check(1_000));
  await expect(Effect.runPromise(budget.check(10_001))).rejects.toThrow('Budget conversation-bytes');
  expect(await Effect.runPromise(budget.snapshot())).toMatchObject({ peakConversationBytes: 10_001 });
});

it('uses the original monotonic deadline and preserves cancellation across callers', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    const budget = Effect.runSync(RunBudget.make(limits));
    clock.mockReturnValue(10_101);
    await expect(Effect.runPromise(budget.check())).rejects.toThrow('Budget deadline');
    const cancelled = Effect.runSync(RunBudget.make(limits));
    await Effect.runPromise(cancelled.cancel());
    await expect(Effect.runPromise(cancelled.check())).rejects.toThrow('Budget cancelled');
    expect(await Effect.runPromise(cancelled.snapshot())).toMatchObject({ cancelled: true });
  } finally {
    clock.mockRestore();
  }
});
