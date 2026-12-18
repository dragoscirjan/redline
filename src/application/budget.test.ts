import { Effect, Result } from 'effect';
import { expect, it, vi } from 'vitest';
import { RunBudget, ToolAllowance } from './budget.ts';

const limits = {
  timeoutMs: 10_000,
  maxModelCalls: 2,
  maxOutputTokens: 100,
  maxRequestBytes: 10_000,
  maxResponseBytes: 10_000,
  maxConversationBytes: 10_000,
};

it.each([0, 50])('rejects the removed global tool-call limit %s at the runtime boundary', (maxToolCalls) => {
  const legacyLimits = { ...limits, maxToolCalls };
  expect(Effect.runSync(Effect.result(RunBudget.make(legacyLimits)))).toMatchObject({
    _tag: 'Failure',
    failure: { code: 'invalid-limits' },
  });
});

it('accounts a large review with omitted cumulative quotas and unknown model usage', () => {
  const budget = Effect.runSync(RunBudget.make({ timeoutMs: 10000, maxConversationBytes: 2_000_000 }));
  for (let index = 0; index < 150; index++) {
    const reservation = Effect.runSync(
      budget.reserve({ kind: 'model', outputTokens: 100000, requestBytes: 200000, conversationBytes: 200000 }),
    );
    Effect.runSync(budget.record({ reservation, responseBytes: 200000 }));
  }
  expect(Effect.runSync(budget.snapshot())).toMatchObject({
    limits: { timeoutMs: 10000, maxConversationBytes: 2000000 },
    modelCalls: 150,
    reservedOutputTokens: 15000000,
    unknownModelCalls: 150,
    requestBytes: 30000000,
    responseBytes: 30000000,
    pendingModelCalls: 0,
    usage: { outputTokens: null },
  });
});

it('accounts tool operations without a global count cap', () => {
  const budget = Effect.runSync(RunBudget.make(limits));
  for (let index = 0; index < 60; index++) {
    const reservation = Effect.runSync(
      budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 1, conversationBytes: 0 }),
    );
    Effect.runSync(budget.record({ reservation, responseBytes: 1 }));
  }
  expect(Effect.runSync(budget.snapshot())).toMatchObject({ toolCalls: 60, requestBytes: 60, responseBytes: 60 });
  expect(Effect.runSync(budget.snapshot()).limits).not.toHaveProperty('maxToolCalls');
});

it('isolates file tool exhaustion without charging refused work to the shared run', () => {
  const budget = Effect.runSync(RunBudget.make(limits));
  const first = Effect.runSync(ToolAllowance.make('file', 1));
  const second = Effect.runSync(ToolAllowance.make('file', 1));
  const operation = { kind: 'tool' as const, outputTokens: 0, requestBytes: 3, conversationBytes: 0 };
  const reservation = Effect.runSync(budget.reserve(operation, first));
  Effect.runSync(budget.record({ reservation, responseBytes: 2 }));
  expect(Effect.runSync(Effect.result(budget.reserve(operation, first)))).toMatchObject({
    _tag: 'Failure',
    failure: {
      code: 'tool-calls',
      diagnostic: {
        resource: 'tool-calls',
        scope: 'file',
        unit: 'calls',
        limit: 1,
        used: 1,
        reserved: 0,
        requested: 1,
      },
    },
  });
  const other = Effect.runSync(budget.reserve(operation, second));
  Effect.runSync(budget.record({ reservation: other, responseBytes: 2 }));
  expect(Effect.runSync(budget.snapshot())).toMatchObject({
    toolCalls: 2,
    requestBytes: 6,
    responseBytes: 4,
    cancelled: false,
  });
});

it('admits only one concurrent tool when a file has one remaining operation', async () => {
  const budget = Effect.runSync(RunBudget.make(limits));
  const allowance = Effect.runSync(ToolAllowance.make('file', 1));
  const reservation = budget.reserve(
    { kind: 'tool', outputTokens: 0, requestBytes: 1, conversationBytes: 0 },
    allowance,
  );
  const results = await Effect.runPromise(
    Effect.forEach(Array.from({ length: 100 }), () => Effect.result(reservation), { concurrency: 'unbounded' }),
  );
  expect(results.filter(Result.isSuccess)).toHaveLength(1);
  expect(Effect.runSync(budget.snapshot())).toMatchObject({ toolCalls: 1, requestBytes: 1 });
});

it('does not spend a local allowance on global refusal or model admission', () => {
  const budget = Effect.runSync(RunBudget.make({ ...limits, maxRequestBytes: 5 }));
  const allowance = Effect.runSync(ToolAllowance.make('warmup', 1));
  expect(
    Effect.runSync(
      Effect.result(
        budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 6, conversationBytes: 0 }, allowance),
      ),
    ),
  ).toMatchObject({
    _tag: 'Failure',
    failure: { code: 'request-bytes', diagnostic: { scope: 'run' } },
  });
  Effect.runSync(budget.reserve({ kind: 'model', outputTokens: 1, requestBytes: 1, conversationBytes: 0 }, allowance));
  Effect.runSync(budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 1, conversationBytes: 0 }, allowance));
  expect(Effect.runSync(budget.snapshot())).toMatchObject({ modelCalls: 1, toolCalls: 1, requestBytes: 2 });
});

it.each(['file', 'warmup'] as const)('leaves no local tool allowance when the %s limit is zero', (scope) => {
  const budget = Effect.runSync(RunBudget.make(limits));
  const allowance = Effect.runSync(ToolAllowance.make(scope, 0));
  expect(
    Effect.runSync(
      Effect.result(
        budget.reserve({ kind: 'tool', outputTokens: 0, requestBytes: 1, conversationBytes: 0 }, allowance),
      ),
    ),
  ).toMatchObject({
    _tag: 'Failure',
    failure: { diagnostic: { scope, limit: 0, used: 0, requested: 1 } },
  });
  expect(Effect.runSync(budget.snapshot())).toMatchObject({ toolCalls: 0, requestBytes: 0, cancelled: false });
});

it.each([-1, 0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid local operation limits: %s',
  (limit) => {
    expect(Effect.runSync(Effect.result(ToolAllowance.make('file', limit)))).toMatchObject({
      _tag: 'Failure',
      failure: { code: 'invalid-limits' },
    });
  },
);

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
