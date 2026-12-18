import { Effect, Result } from 'effect';
import type { ModelResponse } from '../model-runtime/types.ts';

export interface RunLimits {
  readonly timeoutMs: number;
  readonly maxModelCalls?: number;
  readonly maxOutputTokens?: number;
  readonly maxRequestBytes?: number;
  readonly maxResponseBytes?: number;
  readonly maxConversationBytes: number;
}
export type BudgetFailureCode =
  | 'invalid-limits'
  | 'invalid-usage'
  | 'invalid-reservation'
  | 'model-calls'
  | 'tool-calls'
  | 'output-tokens'
  | 'request-bytes'
  | 'response-bytes'
  | 'conversation-bytes'
  | 'deadline'
  | 'cancelled';
const usageFields = ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'reasoningTokens'] as const;
export interface BudgetDiagnostic {
  readonly resource:
    | 'model-calls'
    | 'tool-calls'
    | 'output-tokens'
    | 'request-bytes'
    | 'response-bytes'
    | 'conversation-bytes'
    | 'deadline';
  readonly scope: 'run' | 'response' | 'file' | 'warmup';
  readonly unit: 'tokens' | 'calls' | 'bytes' | 'ms';
  readonly limit: number;
  /** Accounted use includes outstanding and unreported output allowances. */
  readonly used: number;
  /** Subset of accounted use held by in-flight model requests. */
  readonly reserved: number;
  readonly requested: number;
}
export class BudgetFailure extends Error {
  readonly code: BudgetFailureCode;
  readonly diagnostic?: BudgetDiagnostic;
  constructor(code: BudgetFailureCode, diagnostic?: BudgetDiagnostic) {
    super(
      diagnostic?.scope === 'file' || diagnostic?.scope === 'warmup'
        ? `Budget ${code}: ${diagnostic.scope} allowance used ${diagnostic.used} of ${diagnostic.limit}; requested ${diagnostic.requested}`
        : `Budget ${code}`,
    );
    this.name = 'BudgetFailure';
    this.code = code;
    if (diagnostic !== undefined) this.diagnostic = diagnostic;
  }
}
/** Counts operations for one task without copying any shared run resources. */
export class ToolAllowance {
  private used = 0;

  private readonly scope: 'file' | 'warmup';
  private readonly limit: number;

  private constructor(scope: 'file' | 'warmup', limit: number) {
    this.scope = scope;
    this.limit = limit;
  }

  static make(scope: 'file' | 'warmup', limit: number): Effect.Effect<ToolAllowance, BudgetFailure> {
    return Effect.suspend(() =>
      Effect.fromResult(
        Result.gen(function* () {
          yield* count(limit, 'invalid-limits');
          if (scope !== 'file' && scope !== 'warmup') return yield* Result.fail(new BudgetFailure('invalid-limits'));
          return new ToolAllowance(scope, limit);
        }),
      ),
    );
  }

  admit(): Result.Result<void, BudgetFailure> {
    if (this.used >= this.limit)
      return Result.fail(
        new BudgetFailure('tool-calls', {
          resource: 'tool-calls',
          scope: this.scope,
          unit: 'calls',
          limit: this.limit,
          used: this.used,
          reserved: 0,
          requested: 1,
        }),
      );
    this.used++;
    return Result.succeed(undefined);
  }
}

export type BudgetReservation = Readonly<{ kind: 'model' | 'tool'; outputTokens: number }>;
export interface RunUsage {
  readonly reservation: BudgetReservation;
  readonly responseBytes: number;
  readonly usage?: ModelResponse['usage'];
}
export interface BudgetSnapshot {
  /** Optional for reports written before numeric budget diagnostics. Never contains credentials. */
  readonly limits?: RunLimits;
  readonly pendingOutputTokens?: number;
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly reservedOutputTokens: number;
  readonly requestBytes: number;
  readonly responseBytes: number;
  readonly remainingMs: number;
  readonly usage: ModelResponse['usage'];
  readonly unknownModelCalls: number;
  readonly cost: null;
  readonly cancelled: boolean;
  readonly pendingModelCalls: number;
  readonly peakConversationBytes: number;
}

/** A single allowance starts at construction and is shared by every caller. */
export class RunBudget {
  private readonly started = performance.now();
  private readonly limits: RunLimits;
  private modelCalls = 0;
  private toolCalls = 0;
  private reservedOutputTokens = 0;
  private requestBytes = 0;
  private responseBytes = 0;
  private cancelled = false;
  private accountingInvalid = false;
  private peakConversationBytes = 0;
  private readonly pending = new Set<BudgetReservation>();
  private unknownModelCalls = 0;
  private readonly usage: { -readonly [Key in keyof ModelResponse['usage']]: number | null } = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cachedInputTokens: 0,
    reasoningTokens: 0,
  };

  private constructor(limits: RunLimits) {
    this.limits = Object.freeze({ ...limits });
  }

  static make(limits: RunLimits): Effect.Effect<RunBudget, BudgetFailure> {
    return Effect.suspend(() =>
      Effect.fromResult(
        Result.gen(function* () {
          const required = ['timeoutMs', 'maxConversationBytes'] as const;
          const optional = ['maxModelCalls', 'maxOutputTokens', 'maxRequestBytes', 'maxResponseBytes'] as const;
          yield* data(limits, required, 'invalid-limits', optional);
          for (const key of required) yield* count(limits[key], 'invalid-limits', 1);
          for (const key of optional) if (Object.hasOwn(limits, key)) yield* count(limits[key], 'invalid-limits', 1);
          return new RunBudget(limits);
        }),
      ),
    );
  }

  cancel(): Effect.Effect<void> {
    return Effect.sync(() => {
      this.cancelled = true;
    });
  }

  check(conversationBytes = 0): Effect.Effect<void, BudgetFailure> {
    return Effect.suspend(() =>
      Effect.fromResult(
        Result.gen(this, function* () {
          yield* this.checkNow();
          yield* this.conversationNow(conversationBytes);
        }),
      ),
    );
  }

  reserve(
    input: {
      readonly kind: 'model' | 'tool';
      readonly outputTokens: number;
      readonly requestBytes: number;
      readonly conversationBytes: number;
    },
    toolAllowance?: ToolAllowance,
  ): Effect.Effect<BudgetReservation, BudgetFailure> {
    return Effect.suspend(() =>
      Effect.fromResult(
        Result.gen(this, function* () {
          yield* this.checkNow();
          yield* data(input, ['kind', 'outputTokens', 'requestBytes', 'conversationBytes'], 'invalid-usage');
          if (input.kind !== 'model' && input.kind !== 'tool')
            return yield* Result.fail(new BudgetFailure('invalid-usage'));
          yield* count(input.outputTokens, 'invalid-usage', input.kind === 'model' ? 1 : 0);
          if (input.kind === 'tool' && input.outputTokens !== 0)
            return yield* Result.fail(new BudgetFailure('invalid-usage'));
          yield* count(input.requestBytes, 'invalid-usage');
          yield* count(input.conversationBytes, 'invalid-usage');
          if (
            input.kind === 'model' &&
            this.limits.maxModelCalls !== undefined &&
            this.modelCalls >= this.limits.maxModelCalls
          )
            return yield* Result.fail(this.failure('model-calls', 1));
          if (
            this.limits.maxOutputTokens !== undefined &&
            input.outputTokens > this.limits.maxOutputTokens - this.reservedOutputTokens
          )
            return yield* Result.fail(this.failure('output-tokens', input.outputTokens));
          if (
            this.limits.maxRequestBytes !== undefined &&
            input.requestBytes > this.limits.maxRequestBytes - this.requestBytes
          )
            return yield* Result.fail(this.failure('request-bytes', input.requestBytes));
          yield* count(this.requestBytes + input.requestBytes, 'invalid-usage');
          yield* count(this.reservedOutputTokens + input.outputTokens, 'invalid-usage');
          yield* count((input.kind === 'model' ? this.modelCalls : this.toolCalls) + 1, 'invalid-usage');
          yield* this.conversationNow(input.conversationBytes);
          if (input.kind === 'tool' && toolAllowance !== undefined) yield* toolAllowance.admit();
          if (input.kind === 'model') this.modelCalls++;
          else this.toolCalls++;
          this.reservedOutputTokens += input.outputTokens;
          this.requestBytes += input.requestBytes;
          const reservation = Object.freeze({ kind: input.kind, outputTokens: input.outputTokens });
          this.pending.add(reservation);
          return reservation;
        }),
      ),
    );
  }

  record(input: RunUsage): Effect.Effect<void, BudgetFailure> {
    return Effect.suspend(() => {
      const result = Result.gen(this, function* () {
        const hasUsage = yield* Result.try({
          try: () => input.usage !== undefined,
          catch: () => new BudgetFailure('invalid-usage'),
        });
        yield* data(
          input,
          !hasUsage ? ['reservation', 'responseBytes'] : ['reservation', 'responseBytes', 'usage'],
          'invalid-usage',
        );
        if (!this.pending.has(input.reservation)) return yield* Result.fail(new BudgetFailure('invalid-reservation'));
        yield* count(input.responseBytes, 'invalid-usage');
        if (!Number.isSafeInteger(this.responseBytes + input.responseBytes))
          return yield* Result.fail(new BudgetFailure('invalid-usage'));
        if (input.usage !== undefined) {
          yield* data(input.usage, usageFields, 'invalid-usage');
          for (const key of usageFields) {
            const value = input.usage[key];
            if (value !== null) yield* count(value, 'invalid-usage');
            if (value !== null && this.usage[key] !== null && !Number.isSafeInteger(value + this.usage[key]))
              return yield* Result.fail(new BudgetFailure('invalid-usage'));
          }
        }
        const outputTokens = input.reservation.kind === 'model' ? input.usage?.outputTokens : undefined;
        const nextReserved =
          outputTokens == null
            ? this.reservedOutputTokens
            : this.reservedOutputTokens - input.reservation.outputTokens + outputTokens;
        if (!Number.isSafeInteger(nextReserved)) return yield* Result.fail(new BudgetFailure('invalid-usage'));
        this.pending.delete(input.reservation);
        this.responseBytes += input.responseBytes;
        if (input.reservation.kind === 'model') {
          if (input.usage === undefined || input.usage.outputTokens === null) this.unknownModelCalls++;
          for (const key of usageFields) {
            const value = input.usage?.[key] ?? null;
            const previous = this.usage[key];
            this.usage[key] = previous === null || value === null ? null : previous + value;
          }
          this.reservedOutputTokens = nextReserved;
        }
        if (this.limits.maxResponseBytes !== undefined && this.responseBytes > this.limits.maxResponseBytes)
          return yield* Result.fail(this.failure('response-bytes'));
        if (this.limits.maxOutputTokens !== undefined && this.reservedOutputTokens > this.limits.maxOutputTokens)
          return yield* Result.fail(this.failure('output-tokens'));
        if (
          input.reservation.kind === 'model' &&
          input.usage?.outputTokens != null &&
          input.usage.outputTokens > input.reservation.outputTokens
        )
          return yield* Result.fail(
            new BudgetFailure('output-tokens', {
              resource: 'output-tokens',
              scope: 'response',
              unit: 'tokens',
              limit: input.reservation.outputTokens,
              used: input.usage.outputTokens,
              reserved: 0,
              requested: 0,
            }),
          );
      });
      if (Result.isFailure(result) && result.failure.code === 'invalid-usage') this.accountingInvalid = true;
      return Effect.fromResult(result);
    });
  }

  snapshot(): Effect.Effect<BudgetSnapshot, BudgetFailure> {
    return Effect.sync(() => ({
      limits: { ...this.limits },
      pendingOutputTokens: this.pendingTokens(),
      modelCalls: this.modelCalls,
      toolCalls: this.toolCalls,
      reservedOutputTokens: this.reservedOutputTokens,
      requestBytes: this.requestBytes,
      responseBytes: this.responseBytes,
      remainingMs: Math.max(0, this.limits.timeoutMs - (performance.now() - this.started)),
      usage:
        this.pendingModels() > 0
          ? { inputTokens: null, outputTokens: null, totalTokens: null, cachedInputTokens: null, reasoningTokens: null }
          : { ...this.usage },
      unknownModelCalls: this.unknownModelCalls,
      cost: null,
      cancelled: this.cancelled,
      pendingModelCalls: this.pendingModels(),
      peakConversationBytes: this.peakConversationBytes,
    }));
  }

  private pendingTokens(): number {
    let total = 0;
    for (const item of this.pending) if (item.kind === 'model') total += item.outputTokens;
    return total;
  }

  private failure(resource: Exclude<BudgetDiagnostic['resource'], 'tool-calls'>, requested = 0): BudgetFailure {
    const measurements: Record<typeof resource, readonly [BudgetDiagnostic['unit'], number | undefined, number]> = {
      'model-calls': ['calls', this.limits.maxModelCalls, this.modelCalls],
      'output-tokens': ['tokens', this.limits.maxOutputTokens, this.reservedOutputTokens],
      'request-bytes': ['bytes', this.limits.maxRequestBytes, this.requestBytes],
      'response-bytes': ['bytes', this.limits.maxResponseBytes, this.responseBytes],
      'conversation-bytes': ['bytes', this.limits.maxConversationBytes, this.peakConversationBytes],
      deadline: ['ms', this.limits.timeoutMs, Math.max(0, performance.now() - this.started)],
    };
    const [unit, limit, used] = measurements[resource];
    if (limit === undefined) return new BudgetFailure('invalid-limits');
    return new BudgetFailure(resource, {
      resource,
      scope: 'run',
      unit,
      limit,
      used,
      reserved: resource === 'output-tokens' ? this.pendingTokens() : 0,
      requested,
    });
  }

  private pendingModels(): number {
    let total = 0;
    for (const item of this.pending) if (item.kind === 'model') total++;
    return total;
  }

  private conversationNow(bytes: number): Result.Result<void, BudgetFailure> {
    return Result.gen(this, function* () {
      yield* count(bytes, 'invalid-usage');
      this.peakConversationBytes = Math.max(bytes, this.peakConversationBytes);
      if (bytes > this.limits.maxConversationBytes) return yield* Result.fail(this.failure('conversation-bytes'));
    });
  }

  private checkNow(): Result.Result<void, BudgetFailure> {
    return Result.gen(this, function* () {
      if (this.accountingInvalid) return yield* Result.fail(new BudgetFailure('invalid-usage'));
      if (this.cancelled) return yield* Result.fail(new BudgetFailure('cancelled'));
      if (performance.now() - this.started >= this.limits.timeoutMs)
        return yield* Result.fail(this.failure('deadline'));
      if (this.limits.maxResponseBytes !== undefined && this.responseBytes > this.limits.maxResponseBytes)
        return yield* Result.fail(this.failure('response-bytes'));
      if (this.limits.maxOutputTokens !== undefined && this.reservedOutputTokens > this.limits.maxOutputTokens)
        return yield* Result.fail(this.failure('output-tokens'));
    });
  }
}
function data(
  value: unknown,
  fields: readonly string[],
  code: BudgetFailureCode,
  optional: readonly string[] = [],
): Result.Result<void, BudgetFailure> {
  return Result.gen(function* () {
    const invalid = yield* Result.try({
      try: () =>
        value === null ||
        typeof value !== 'object' ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
        Reflect.ownKeys(value).some(
          (key) => typeof key !== 'string' || (!fields.includes(key) && !optional.includes(key)),
        ) ||
        fields.some((key) => !Object.hasOwn(value, key)) ||
        Object.values(Object.getOwnPropertyDescriptors(value)).some(
          (descriptor) => !('value' in descriptor) || !descriptor.enumerable,
        ),
      catch: () => new BudgetFailure(code),
    });
    if (invalid) return yield* Result.fail(new BudgetFailure(code));
  });
}
function count(value: unknown, code: BudgetFailureCode, minimum = 0): Result.Result<void, BudgetFailure> {
  return Result.gen(function* () {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum)
      return yield* Result.fail(new BudgetFailure(code));
  });
}
