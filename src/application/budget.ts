import { Effect } from 'effect';
import type { ModelResponse } from '../model-runtime/types.ts';

export interface RunLimits {
  readonly timeoutMs: number;
  readonly maxModelCalls: number;
  readonly maxToolCalls: number;
  readonly maxOutputTokens: number;
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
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
export class BudgetFailure extends Error {
  readonly code: BudgetFailureCode;
  constructor(code: BudgetFailureCode) {
    super(`Budget ${code}`);
    this.name = 'BudgetFailure';
    this.code = code;
  }
}
export type BudgetReservation = Readonly<{ kind: 'model' | 'tool'; outputTokens: number }>;
export interface RunUsage {
  readonly reservation: BudgetReservation;
  readonly responseBytes: number;
  readonly usage?: ModelResponse['usage'];
}
export interface BudgetSnapshot {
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

  constructor(limits: RunLimits) {
    const fields = [
      'timeoutMs',
      'maxModelCalls',
      'maxToolCalls',
      'maxOutputTokens',
      'maxRequestBytes',
      'maxResponseBytes',
      'maxConversationBytes',
    ] as const;
    data(limits, fields, 'invalid-limits');
    for (const key of fields) count(limits[key], 'invalid-limits', key === 'maxToolCalls' ? 0 : 1);
    this.limits = Object.freeze({ ...limits });
  }

  cancel(): Effect.Effect<void> {
    return Effect.sync(() => {
      this.cancelled = true;
    });
  }

  check(conversationBytes = 0): Effect.Effect<void, BudgetFailure> {
    return Effect.try({
      try: () => {
        this.checkNow();
        this.conversationNow(conversationBytes);
      },
      catch: budgetFailure,
    });
  }

  reserve(input: {
    readonly kind: 'model' | 'tool';
    readonly outputTokens: number;
    readonly requestBytes: number;
    readonly conversationBytes: number;
  }): Effect.Effect<BudgetReservation, BudgetFailure> {
    return Effect.try({
      try: () => {
        this.checkNow();
        data(input, ['kind', 'outputTokens', 'requestBytes', 'conversationBytes'], 'invalid-usage');
        if (input.kind !== 'model' && input.kind !== 'tool') throw new BudgetFailure('invalid-usage');
        count(input.outputTokens, 'invalid-usage', input.kind === 'model' ? 1 : 0);
        if (input.kind === 'tool' && input.outputTokens !== 0) throw new BudgetFailure('invalid-usage');
        count(input.requestBytes, 'invalid-usage');
        count(input.conversationBytes, 'invalid-usage');
        if (input.kind === 'model' && this.modelCalls >= this.limits.maxModelCalls)
          throw new BudgetFailure('model-calls');
        if (input.kind === 'tool' && this.toolCalls >= this.limits.maxToolCalls) throw new BudgetFailure('tool-calls');
        if (input.outputTokens > this.limits.maxOutputTokens - this.reservedOutputTokens)
          throw new BudgetFailure('output-tokens');
        if (this.requestBytes + input.requestBytes > this.limits.maxRequestBytes)
          throw new BudgetFailure('request-bytes');
        this.conversationNow(input.conversationBytes);
        if (input.kind === 'model') this.modelCalls++;
        else this.toolCalls++;
        this.reservedOutputTokens += input.outputTokens;
        this.requestBytes += input.requestBytes;
        const reservation = Object.freeze({ kind: input.kind, outputTokens: input.outputTokens });
        this.pending.add(reservation);
        return reservation;
      },
      catch: budgetFailure,
    });
  }

  record(input: RunUsage): Effect.Effect<void, BudgetFailure> {
    return Effect.try({
      try: () => {
        data(
          input,
          input.usage === undefined ? ['reservation', 'responseBytes'] : ['reservation', 'responseBytes', 'usage'],
          'invalid-usage',
        );
        if (!this.pending.has(input.reservation)) throw new BudgetFailure('invalid-reservation');
        count(input.responseBytes, 'invalid-usage');
        if (!Number.isSafeInteger(this.responseBytes + input.responseBytes)) throw new BudgetFailure('invalid-usage');
        if (input.usage !== undefined) {
          data(input.usage, usageFields, 'invalid-usage');
          for (const key of usageFields) {
            const value = input.usage[key];
            if (value !== null) count(value, 'invalid-usage');
            if (value !== null && this.usage[key] !== null && !Number.isSafeInteger(value + this.usage[key]))
              throw new BudgetFailure('invalid-usage');
          }
        }
        const outputTokens = input.reservation.kind === 'model' ? input.usage?.outputTokens : undefined;
        const nextReserved =
          outputTokens == null
            ? this.reservedOutputTokens
            : this.reservedOutputTokens - input.reservation.outputTokens + outputTokens;
        if (!Number.isSafeInteger(nextReserved)) throw new BudgetFailure('invalid-usage');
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
        if (this.responseBytes > this.limits.maxResponseBytes) throw new BudgetFailure('response-bytes');
        if (
          this.reservedOutputTokens > this.limits.maxOutputTokens ||
          (input.reservation.kind === 'model' &&
            input.usage?.outputTokens !== undefined &&
            input.usage.outputTokens !== null &&
            input.usage.outputTokens > input.reservation.outputTokens)
        )
          throw new BudgetFailure('output-tokens');
      },
      catch: (error) => {
        const failure = budgetFailure(error);
        if (failure.code === 'invalid-usage') this.accountingInvalid = true;
        return failure;
      },
    });
  }

  snapshot(): Effect.Effect<BudgetSnapshot, BudgetFailure> {
    return Effect.sync(() => ({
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

  private pendingModels(): number {
    let total = 0;
    for (const item of this.pending) if (item.kind === 'model') total++;
    return total;
  }

  private conversationNow(bytes: number): void {
    count(bytes, 'invalid-usage');
    this.peakConversationBytes = Math.max(bytes, this.peakConversationBytes);
    if (bytes > this.limits.maxConversationBytes) throw new BudgetFailure('conversation-bytes');
  }

  private checkNow(): void {
    if (this.accountingInvalid) throw new BudgetFailure('invalid-usage');
    if (this.cancelled) throw new BudgetFailure('cancelled');
    if (performance.now() - this.started >= this.limits.timeoutMs) throw new BudgetFailure('deadline');
    if (this.responseBytes > this.limits.maxResponseBytes) throw new BudgetFailure('response-bytes');
    if (this.reservedOutputTokens > this.limits.maxOutputTokens) throw new BudgetFailure('output-tokens');
  }
}
function data(value: unknown, fields: readonly string[], code: BudgetFailureCode): void {
  if (
    value === null ||
    typeof value !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key)) ||
    Object.values(Object.getOwnPropertyDescriptors(value)).some(
      (descriptor) => !('value' in descriptor) || !descriptor.enumerable,
    )
  )
    throw new BudgetFailure(code);
}
function count(value: unknown, code: BudgetFailureCode, minimum = 0): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) throw new BudgetFailure(code);
}
function budgetFailure(error: unknown): BudgetFailure {
  return error instanceof BudgetFailure ? error : new BudgetFailure('invalid-usage');
}
