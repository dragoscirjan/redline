import { BudgetFailure } from '../application/budget.ts';
import { McpFailure } from '../mcp/contracts.ts';
import { safeModelRejection } from '../model-runtime/rejection.ts';
import { ConversationFailure, ModelFailure } from '../model-runtime/types.ts';
import type { ReviewAttempt, ReviewAttemptDiagnostic } from './types.ts';

/** Only application-owned stages and codes cross the persisted diagnostic boundary. */
export class AttemptBoundaryFailure extends Error {
  readonly diagnostic: ReviewAttemptDiagnostic;
  constructor(diagnostic: ReviewAttemptDiagnostic) {
    super(diagnostic.code);
    this.diagnostic = diagnostic;
  }
}
export class ReviewAttemptFailure extends Error {
  readonly attempt: ReviewAttempt;
  constructor(attempt: ReviewAttempt) {
    super(attempt.failure?.code ?? 'review-attempt-failed');
    this.attempt = attempt;
  }
}
export function attemptDiagnostic(error: unknown, modelResponded = false): ReviewAttemptDiagnostic {
  if (error instanceof AttemptBoundaryFailure) return error.diagnostic;
  if (error instanceof BudgetFailure) return { stage: 'budget', code: `budget-${error.code}`, retryable: false };
  if (error instanceof ModelFailure) {
    const retryable =
      ['transport', 'timeout', 'incomplete', 'output-schema', 'invalid-response'].includes(error.code) ||
      (error.code === 'credential-exposure' && modelResponded) ||
      (error.code === 'provider' &&
        error.status !== undefined &&
        ([408, 409, 429].includes(error.status) || (error.status >= 500 && error.status <= 599)));
    const rejection = safeModelRejection(error.rejection);
    const rejections = error.rejections?.slice(0, 8).flatMap((issue) => {
      const safe = safeModelRejection(issue);
      return safe === undefined ? [] : [safe];
    });
    return {
      ...(rejections === undefined ? {} : { rejections }),
      ...(rejection === undefined ? {} : { rejection }),
      stage: 'model',
      code: `model-${error.code}`,
      retryable,
      ...(error.status !== undefined && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599
        ? { httpStatus: error.status }
        : {}),
    };
  }
  if (error instanceof ConversationFailure)
    return {
      stage: 'conversation',
      code: `conversation-${error.code}`,
      retryable: error.code === 'tool-timeout' || error.correctable,
      ...(error.tool === undefined ? {} : { tool: error.tool }),
    };
  return { stage: 'unknown', code: 'review-attempt-failed', retryable: false };
}
export function boundary(
  stage: ReviewAttemptDiagnostic['stage'],
  code: string,
  retryable = false,
): AttemptBoundaryFailure {
  return new AttemptBoundaryFailure({ stage, code, retryable });
}

export function sourceBoundary(stage: 'source' | 'evidence', error: unknown): AttemptBoundaryFailure {
  if (
    error instanceof McpFailure &&
    ['invalid-path', 'symlink-denied', 'source-byte-limit', 'capture-changed', 'binary-source'].includes(error.code)
  )
    return boundary(stage, error.code === 'capture-changed' ? 'capture-changed' : `capture-${error.code}`);
  if (error instanceof Error) {
    if (['Captured source changed', 'Captured diff changed'].includes(error.message))
      return boundary(stage, 'capture-changed');
    if ('code' in error && error.code === 'ENOENT') return boundary(stage, 'capture-source-missing');
    if ('code' in error && (error.code === 'EACCES' || error.code === 'EPERM'))
      return boundary(stage, 'capture-access-denied');
  }
  return boundary(stage, `${stage}-unavailable`);
}

export function safeNativeFinish(value: string | null | undefined): string | null {
  return value !== undefined &&
    value !== null &&
    [
      'stop',
      'tool_calls',
      'function_call',
      'length',
      'content_filter',
      'completed',
      'incomplete',
      'failed',
      'cancelled',
      'in_progress',
      'queued',
    ].includes(value)
    ? value
    : null;
}
