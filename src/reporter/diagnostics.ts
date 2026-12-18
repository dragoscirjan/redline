import type { BudgetDiagnostic } from '../application/budget.ts';
import type { ReviewAttempt } from '../review/types.ts';
import type { ReviewPresentation } from '../review/validated-report.ts';
import { rejectionText, terminalText, toolFailureText } from './text.ts';

type PresentationRecord = ReviewPresentation['records'][number];
const omissionReasons: ReadonlyMap<string, string> = new Map([
  ['budget-model-calls', 'The shared model-call limit prevented further requests. Check run.maxModelCalls.'],
  ['budget-tool-calls', 'A tool-call allowance prevented further tool use. Numeric refusal details were not recorded.'],
  [
    'budget-output-tokens',
    'The shared output-token allowance prevented another response. Numeric refusal details were not recorded. This is not an account-balance error. Check run.maxOutputTokens.',
  ],
  ['budget-request-bytes', 'The shared request-size limit prevented more data being sent. Check run.maxRequestBytes.'],
  ['budget-response-bytes', 'Received data exceeded the shared response-size limit. Check run.maxResponseBytes.'],
  ['budget-conversation-bytes', 'The model conversation exceeded its size limit. Check run.maxConversationBytes.'],
  ['budget-deadline', 'The review reached its time limit. Check run.timeoutMs.'],
  ['budget-cancelled', 'Review work was cancelled.'],
  ['review-attempt-failed', 'Review attempt failed. No more specific diagnostic was recorded.'],
  ['model-timeout', 'A model request exceeded its configured timeout. Check model.controls.limits.timeoutMs.'],
  ['conversation-tool', 'A model-requested tool call failed. Its underlying cause was not recorded.'],
  ['conversation-tool-timeout', 'A model-requested tool call exceeded its timeout.'],
  ['conversation-tool-result-bytes', 'A model-requested tool result exceeded its size limit.'],
  [
    'model-incomplete',
    'The model did not return a complete review. Check the attempt details and response-token limit.',
  ],
  ['model-output-schema', 'The model response did not match the required review format.'],
  ['model-provider', 'The provider rejected the request. See the HTTP status in the attempt details.'],
  ['model-credential-exposure', 'The credential guard rejected unsafe model data.'],
  ['source-unavailable', 'Required captured source is unavailable.'],
  ['capture-source-missing', 'Required captured source is missing.'],
  ['capture-changed', 'Captured source changed during review. Capture again before retrying.'],
  ['candidate-rejected', 'A suspected finding could not pass validation.'],
  ['candidate-schema-invalid', 'A suspected finding did not match the required format.'],
]);

export function budgetText(budget: BudgetDiagnostic): string {
  const amount = `${Math.ceil(budget.used)} / ${budget.limit} ${budget.unit}`;
  if (budget.resource === 'tool-calls') {
    if (budget.scope === 'file' || budget.scope === 'warmup') {
      const setting = budget.scope === 'file' ? 'review.maxToolCallsPerFile' : 'warmup.maxToolCalls';
      const label = budget.scope === 'file' ? 'File' : 'Warmup';
      return `${label} tool-call allowance reached: ${amount}; next operation needs ${budget.requested} more. Check ${setting}.`;
    }
    return `Recorded tool-call limit reached: ${amount}; next operation needs ${budget.requested} more. This report used a retired run-wide limit.`;
  }
  if (budget.resource === 'output-tokens') {
    if (budget.scope === 'response')
      return `The provider reported ${amount} for one response, exceeding its allowed output. Check model.controls.maxOutputTokens.`;
    if (budget.requested === 0)
      return `Output exceeded the shared run limit: ${amount} accounted, including ${budget.reserved} reserved for in-flight calls. Check the provider's reported usage and run.maxOutputTokens.`;
    return `Shared output allowance refused a response: ${amount} accounted, including ${budget.reserved} reserved for in-flight calls; next response needs ${budget.requested}. This is not an account-balance error. Check run.maxOutputTokens and model.controls.maxOutputTokens.`;
  }
  const settings = {
    'model-calls': 'run.maxModelCalls',
    'request-bytes': 'run.maxRequestBytes',
    'response-bytes': 'run.maxResponseBytes',
    'conversation-bytes': 'run.maxConversationBytes',
    deadline: 'run.timeoutMs',
  } as const;
  return `Review limit reached: ${amount}${budget.requested === 0 ? '' : `; next operation needs ${budget.requested} more`}. Check ${settings[budget.resource]}.`;
}

export function attemptExplanation(attempt: ReviewAttempt): string | undefined {
  if (attempt.failure?.budget !== undefined) return budgetText(attempt.failure.budget);
  if (attempt.nativeFinish === 'length')
    return `The model ran out of response space${attempt.maxOutputTokens === undefined ? '' : ` at its ${attempt.maxOutputTokens}-token cap`}. Output tokens include reasoning${attempt.usage?.reasoningTokens == null ? '' : `, which used ${attempt.usage.reasoningTokens} tokens`}. Check model.controls.maxOutputTokens; the shared run allowance must also cover retries.`;
  return undefined;
}

export function omissionReason(record: PresentationRecord): string {
  const failure = record.attempts.at(-1)?.failure;
  if (failure?.tool !== undefined && record.reason === failure.code) return toolFailureText(failure.tool);
  if (failure?.budget !== undefined && record.reason === failure.code) return budgetText(failure.budget);
  if (failure?.code === 'model-output-schema' && record.reason === failure.code) {
    const issues = failure.rejections ?? (failure.rejection === undefined ? [] : [failure.rejection]);
    const missing = issues.flatMap((issue) =>
      issue.missingProperty === undefined ? [] : [`${issue.path ?? ''}/${issue.missingProperty}`],
    );
    if (missing.length > 0) return `Model response omitted required fields: ${missing.join(', ')}.`;
    if (issues[0] !== undefined) return `Model response failed schema validation. ${rejectionText(issues[0])}.`;
  }
  const reason = terminalText(record.reason ?? '').trim() || 'No omission reason was recorded.';
  return omissionReasons.get(reason) ?? reason;
}

export function omissionProgress(report: Pick<ReviewPresentation, 'records' | 'limitations'>): string | undefined {
  const startupBlocked = report.limitations.some((item) => item.code === 'required-warmup-failed');
  const omitted = report.records.filter((record) => record.outcome === 'omitted');
  if (omitted.length === 0) return undefined;
  const started = omitted.filter((record) =>
    record.attempts.some(
      (attempt) => (attempt.modelRequests ?? 0) > 0 || attempt.usage !== null || attempt.nativeFinish !== null,
    ),
  ).length;
  const notStarted = omitted.filter(
    (record) =>
      (record.attempts.length === 0 && startupBlocked) ||
      (record.attempts.length > 0 &&
        record.attempts.every(
          (attempt) => attempt.modelRequests === 0 && attempt.usage === null && attempt.nativeFinish === null,
        )),
  ).length;
  const unknown = omitted.length - started - notStarted;
  return `Not started: ${notStarted}. Started but incomplete: ${started}.${unknown === 0 ? '' : ` Start unknown: ${unknown}. Older reports may lack request counts.`}`;
}

export function selectionSummary(report: ReviewPresentation): string | undefined {
  const count = report.coverage.capture?.excludedUntrackedFiles ?? 0;
  if (count === 0) return undefined;
  return count === 1
    ? '1 untracked file was excluded. Use --untracked to review it.'
    : `${count} untracked files were excluded. Use --untracked to review them.`;
}

export function budgetSummary(report: ReviewPresentation): readonly string[] {
  const { usage } = report;
  const limits = usage.limits;
  const recordedToolLimit: unknown = limits === undefined ? undefined : Reflect.get(limits, 'maxToolCalls');
  const responses = [
    ...new Set(
      report.records.flatMap((record) =>
        record.attempts.flatMap((attempt) => (attempt.maxOutputTokens === undefined ? [] : [attempt.maxOutputTokens])),
      ),
    ),
  ];
  return [
    `Output tokens: ${usage.usage.outputTokens ?? 'unknown'}${limits === undefined ? '' : ` / ${limits.maxOutputTokens}`} reported; reasoning ${usage.usage.reasoningTokens ?? 'unknown'}, included in output.`,
    `Output accounted: ${usage.reservedOutputTokens} tokens; in-flight reservations ${usage.pendingOutputTokens ?? 'unknown'}.${responses.length === 0 ? '' : ` Per-response cap: ${responses.join(', ')} tokens.`}`,
    ...(limits === undefined
      ? ['Run limits were not recorded in this older report.']
      : [
          `Model calls: ${usage.modelCalls} / ${limits.maxModelCalls}. Tool calls: ${usage.toolCalls}${typeof recordedToolLimit === 'number' ? ` / ${recordedToolLimit}` : ' (no global count cap)'}.`,
          `Time: ${Math.max(0, Math.round(limits.timeoutMs - usage.remainingMs))} / ${limits.timeoutMs} ms; ${Math.round(usage.remainingMs)} ms remaining.`,
        ]),
    ...(usage.unknownModelCalls === 0
      ? []
      : [`Usage is missing for ${usage.unknownModelCalls} model calls; their full output allowances remain charged.`]),
    'Cost: unknown. Redline does not track account funds.',
    ...(report.records.some((record) =>
      record.attempts.some(
        (attempt) => attempt.failure?.budget?.resource === 'output-tokens' && attempt.failure.budget.requested > 0,
      ),
    )
      ? [
          'Each concurrent request reserves its full response allowance. A refused request does not wait for reservations to clear.',
        ]
      : []),
  ];
}
