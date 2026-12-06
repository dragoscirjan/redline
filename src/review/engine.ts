import { Effect, type Scope } from 'effect';
import type { RunBudget } from '../application/budget.ts';
import type { ReviewConfiguration } from '../application/configuration.ts';
import type { CodeContextProvider } from '../code-context/provider.ts';
import { ToolAllowance } from '../mcp/contracts.ts';
import type { ToolDispatcher } from '../mcp/tools.ts';
import type { ModelBindings } from '../model-runtime/bindings.ts';
import { json } from '../model-runtime/contracts.ts';
import type { ConversationRunner, ConversationContext } from '../model-runtime/conversation.ts';
import type { ConversationCheckpoint, ConversationTool, ModelDriver } from '../model-runtime/types.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { attemptDiagnostic, boundary, ReviewAttemptFailure, safeNativeFinish, sourceBoundary } from './attempt.ts';
import { authorityDigest, loadAuthoritativeContext, type ReviewBundle } from './bundle.ts';
import { derivePullRequestVerdict, reviewCoverage, reviewLimitations } from './coverage.ts';
import { DIRECT_REVIEW_GENERATION_SCHEMA } from './generation-schema.ts';
import type { RelatedSpan } from './head-context.ts';
import { parseImpactCandidate, validateImpact } from './impact.ts';
import { buildReviewPrompt, FILE_REVIEW_PROMPT_ID, type ReviewPolicy } from './policy.ts';
import { buildRemediation } from './remediation.ts';
import type { CandidateValidationResult, FileReviewValidator } from './report.ts';
import { reviewCorrectionFeedback } from './retry-feedback.ts';
import { synthesizeReview } from './synthesis.ts';
import type { FileReviewInput, FileReviewRecord, ReviewDocument, PublishedFinding, ReviewAttempt } from './types.ts';

interface ReviewCheckpoint extends ConversationCheckpoint {
  readonly indexQueryObserved: boolean;
}
function credentialSafeCheckpoint(value: ConversationCheckpoint, redaction: ToolAllowance): boolean {
  const native: unknown = JSON.parse(value.continuation.state);
  if (JSON.stringify(redaction.redact(native)) !== JSON.stringify(native)) return false;
  const pending: unknown[] = [native, value.messages];
  while (pending.length > 0) {
    const item = pending.pop();
    if (typeof item === 'string') {
      let decoded: unknown;
      try {
        decoded = JSON.parse(item);
      } catch {
        continue;
      }
      try {
        const bounded = json(decoded, 'invalid-response');
        if (JSON.stringify(redaction.redact(bounded)) !== JSON.stringify(bounded)) return false;
      } catch {
        return false;
      }
    } else if (Array.isArray(item)) pending.push(...item);
    else if (item !== null && typeof item === 'object') pending.push(...Object.values(item));
  }
  return true;
}
export interface ReviewEngineContext {
  readonly configuration: ReviewConfiguration;
  readonly drivers: readonly ModelDriver[];
  readonly bindings: ModelBindings;
  readonly conversation: ConversationRunner;
  readonly conversationContext: ConversationContext;
  readonly codeContext: CodeContextProvider;
  readonly validator: FileReviewValidator;
  readonly budget: RunBudget;
  readonly bundle: ReviewBundle;
  readonly policy: ReviewPolicy;
  readonly related: ReadonlyMap<string, readonly RelatedSpan[]>;
  readonly reviewTools: readonly ConversationTool[];
  readonly indexingReady?: boolean;
  readonly blockedReason?: string | undefined;
  readonly completedRecords?: ReadonlyMap<string, FileReviewRecord>;
  readonly onFileStart?: (file: { readonly fileId: string; readonly path: string }) => void;
  readonly onFileDone?: (record: FileReviewRecord) => void;
}
export function omittedFile(
  file: ReviewBundle['manifest']['files'][number],
  bindingId: string,
  reason: string,
): FileReviewRecord {
  return {
    version: 6,
    fileId: file.id,
    path: file.newPath ?? file.oldPath ?? file.id,
    bindingId,
    outcome: 'omitted',
    reason,
    findings: [],
    rejectedCandidates: [],
    attempts: [],
    context: { status: 'partial', provider: 'static-head', relatedSpans: 0 },
  };
}
export class ReviewEngine {
  private attempt(
    input: FileReviewInput,
    context: ReviewEngineContext,
    attempt: number,
    feedback?: string,
    interrupted?: (attempt: ReviewAttempt) => void,
    checkpoint?: ReviewCheckpoint,
    onCheckpoint?: (checkpoint: ReviewCheckpoint) => void,
  ) {
    return Effect.suspend(() => {
      const started = performance.now();
      let configuredTimeout: number | null = null;
      let nativeFinish: string | null = null;
      let usage: ReviewAttempt['usage'] = null;
      let observed = false;
      let modelResponded = false;
      const execute = Effect.gen(function* () {
        yield* context.budget.check();
        const binding = yield* context.bindings
          .resolve('review', context.configuration, context.drivers)
          .pipe(Effect.mapError(() => boundary('binding', 'binding-unavailable')));
        const selected = context.configuration.bindings.find((item) => item.id === binding.id);
        if (selected === undefined) return yield* Effect.fail(boundary('binding', 'binding-unavailable'));
        const authority = yield* Effect.tryPromise({
          try: (signal) =>
            loadAuthoritativeContext(
              context.bundle,
              input.fileId,
              context.configuration.review.findingScope,
              [],
              signal,
            ),
          catch: (error) => sourceBoundary('source', error),
        });
        const indexing = context.configuration.warmup.indexing;
        const selectedQuery =
          indexing.mode === 'selected' && indexing.query.call.kind === 'mcp' ? indexing.query.call : undefined;
        const queryTool =
          selectedQuery === undefined
            ? undefined
            : context.reviewTools.find(
                (tool) =>
                  tool.route.kind === 'mcp' &&
                  tool.route.connectionId === selectedQuery.connectionId &&
                  tool.route.name === selectedQuery.name,
              );
        let indexQueryObserved = checkpoint?.indexQueryObserved ?? false;
        const observedTools: Pick<ToolDispatcher, 'call'> = {
          call: (request, toolContext) =>
            context.conversationContext.tools.call(request, toolContext).pipe(
              Effect.tap((result) =>
                Effect.sync(() => {
                  if (
                    result.status === 'success' &&
                    request.kind === 'mcp' &&
                    selectedQuery !== undefined &&
                    request.connectionId === selectedQuery.connectionId &&
                    request.name === selectedQuery.name
                  )
                    indexQueryObserved = true;
                }),
              ),
            ),
        };
        const prompt = yield* Effect.try({
          try: () =>
            buildReviewPrompt(input, {
              context: authority,
              policy: context.policy,
              related: context.related.get(input.fileId) ?? [],
              warmup: {
                mode: indexing.mode,
                provider: indexing.mode === 'selected' ? indexing.provider : null,
                ready: context.indexingReady === true,
                queryTool: queryTool?.definition.name ?? null,
              },
            }),
          catch: () => boundary('prompt', 'prompt-unavailable'),
        });
        const remaining = (yield* context.budget.snapshot()).remainingMs;
        const timeoutMs = Math.max(
          1,
          Math.min(
            120000,
            Math.floor(remaining),
            selected.controls.limits.timeoutMs + (attempt - 1) * context.configuration.review.timeoutIncrementMs,
          ),
        );
        configuredTimeout = timeoutMs;
        const candidate = yield* context.conversation.run(
          binding,
          {
            version: 1,
            ...(checkpoint === undefined ? {} : { continuation: checkpoint.continuation }),
            messages:
              checkpoint === undefined
                ? feedback === undefined
                  ? prompt.messages
                  : [...prompt.messages, { role: 'user', content: feedback }]
                : [
                    ...checkpoint.messages,
                    { role: 'user', content: feedback ?? 'Return the corrected candidate document.' },
                  ],
            tools: binding.capabilities.tools ? context.reviewTools : [],
            output: {
              mode: context.configuration.outputMode,
              name: 'file_review',
              schema: DIRECT_REVIEW_GENERATION_SCHEMA,
            },
            ...selected.controls,
            limits: { ...selected.controls.limits, timeoutMs },
          },
          {
            ...context.conversationContext,
            tools: observedTools,
            ...(onCheckpoint === undefined
              ? {}
              : { onCheckpoint: (value: ConversationCheckpoint) => onCheckpoint({ ...value, indexQueryObserved }) }),
            onModelObservation: (observation) => {
              nativeFinish = safeNativeFinish(observation.nativeFinish) ?? nativeFinish;
              if (
                observation.nativeFinish !== null ||
                Object.values(observation.usage ?? {}).some((value) => value !== null)
              )
                modelResponded = true;
              const previous = usage;
              usage = Object.fromEntries(
                ['inputTokens', 'outputTokens', 'totalTokens', 'cachedInputTokens', 'reasoningTokens'].map((key) => {
                  const field = key as keyof NonNullable<ReviewAttempt['usage']>;
                  const before = observed ? previous?.[field] : 0;
                  const current = observation.usage?.[field];
                  return [field, before == null || current == null ? null : before + current];
                }),
              ) as NonNullable<ReviewAttempt['usage']>;
              observed = true;
            },
          },
        );
        nativeFinish = safeNativeFinish(candidate.nativeFinish) ?? nativeFinish;
        if (candidate.requiredCapabilityFailure)
          return yield* Effect.fail(boundary('conversation', 'required-capability-unavailable'));
        const parsed = yield* Effect.try({
          try: () => {
            const redaction = new ToolAllowance();
            redaction.register(context.configuration.selectedCredentials);
            return parseImpactCandidate(redaction.redact(candidate.candidate));
          },
          catch: () => boundary('document', 'document-invalid', true),
        });
        const { document, impact } = parsed;
        const resolved = yield* Effect.tryPromise({
          try: (signal) =>
            loadAuthoritativeContext(
              context.bundle,
              input.fileId,
              context.configuration.review.findingScope,
              document.findings,
              signal,
              impact.callers,
            ),
          catch: (error) => sourceBoundary('evidence', error),
        });
        if (authorityDigest(authority) !== authorityDigest(resolved))
          return yield* Effect.fail(boundary('source', 'source-changed'));
        const impactAnalysis = yield* Effect.try({
          try: () =>
            validateImpact(
              impact,
              resolved,
              context.indexingReady === true,
              indexQueryObserved,
              indexing.mode === 'selected',
            ),
          catch: () => boundary('impact', 'impact-invalid', true),
        });
        const result = yield* Effect.try({
          try: () => context.validator.validateCandidates(document, resolved),
          catch: () => boundary('validation', 'candidate-identity-invalid', true),
        });
        const findings: PublishedFinding[] = [];
        for (const finding of result.findings) {
          const validated = { ...finding };
          delete validated.suggestedChange;
          const remediation = yield* Effect.tryPromise({
            try: () => buildRemediation(finding, resolved),
            catch: () => boundary('remediation', 'remediation-failed'),
          });
          findings.push({ ...validated, ...remediation });
        }
        const incomplete =
          document.outcome === 'omitted' || result.rejectedCandidates.length > 0 || document.contextRequests.length > 0;
        return {
          result,
          record: {
            version: 6 as const,
            fileId: input.fileId,
            path: resolved.file.newPath ?? resolved.file.oldPath ?? input.fileId,
            bindingId: binding.id,
            sourceDigest: authorityDigest(resolved),
            impactAnalysis,
            outcome: incomplete ? ('omitted' as const) : document.outcome,
            reason: incomplete
              ? (document.reason ?? 'Candidate rejection or unavailable follow-up prevents complete coverage.')
              : undefined,
            findings,
            rejectedCandidates: result.rejectedCandidates,
            attempts: [] as readonly ReviewAttempt[],
            ...(incomplete
              ? {
                  attemptFailure:
                    result.rejectedCandidates.length > 0
                      ? result.rejectedCandidates.every((candidate) => candidate.stage === 'parse')
                        ? { stage: 'document' as const, code: 'candidate-schema-invalid', retryable: true }
                        : { stage: 'validation' as const, code: 'candidate-rejected', retryable: true }
                      : { stage: 'evidence' as const, code: 'follow-up-unavailable', retryable: false },
                }
              : {}),
            context: {
              status: 'partial' as const,
              provider: 'static-head' as const,
              relatedSpans: context.related.get(input.fileId)?.length ?? 0,
            },
          },
        };
      });
      const metadata = () => ({
        number: attempt,
        kind:
          checkpoint === undefined
            ? attempt === 1
              ? ('initial' as const)
              : ('retry' as const)
            : ('correction' as const),
        timeoutMs: configuredTimeout,
        elapsedMs: Math.max(0, performance.now() - started),
        nativeFinish,
        usage,
      });
      return execute.pipe(
        Effect.map(({ record, result }) => {
          const { attemptFailure, ...persisted } = record;
          return {
            result,
            record: {
              ...persisted,
              attempts: [
                {
                  ...metadata(),
                  outcome: record.outcome,
                  ...(attemptFailure === undefined ? {} : { failure: attemptFailure, error: attemptFailure.code }),
                },
              ],
            },
          };
        }),
        Effect.mapError((error) => {
          const diagnostic = attemptDiagnostic(error, modelResponded);
          return new ReviewAttemptFailure({
            ...metadata(),
            outcome: 'omitted',
            error: diagnostic.code,
            failure: diagnostic,
          });
        }),
        Effect.onInterrupt(() =>
          Effect.sync(() =>
            interrupted?.({
              ...metadata(),
              outcome: 'omitted',
              error: 'review-interrupted',
              failure: { stage: 'budget', code: 'review-interrupted', retryable: false },
            }),
          ),
        ),
      );
    });
  }
  reviewFile(
    input: FileReviewInput,
    context: ReviewEngineContext,
  ): Effect.Effect<CandidateValidationResult, Error, Scope.Scope> {
    return this.attempt(input, context, 1).pipe(Effect.map((value) => value.result));
  }
  reviewChange(
    capture: CapturedRevision,
    context: ReviewEngineContext,
  ): Effect.Effect<ReviewDocument, Error, Scope.Scope> {
    const attemptFile = this.attempt.bind(this);
    return Effect.gen(function* () {
      const files = context.bundle.manifest.files.filter((file) => file.reviewed);
      let retainedBytes = 0;
      let reportExhausted = false;
      const retain = (file: ReviewBundle['manifest']['files'][number], record: FileReviewRecord): FileReviewRecord => {
        const bytes = Buffer.byteLength(JSON.stringify(record));
        if (retainedBytes + bytes > 4 * 1024 * 1024) {
          reportExhausted = true;
          return {
            ...omittedFile(file, context.configuration.roles.review, 'Review report byte limit'),
            attempts: record.attempts,
          };
        }
        retainedBytes += bytes;
        return record;
      };
      const records = yield* Effect.forEach(
        files,
        (file) =>
          Effect.gen(function* () {
            let record = omittedFile(
              file,
              context.configuration.roles.review,
              context.blockedReason ?? 'Review did not start',
            );
            if (context.blockedReason !== undefined) return context.completedRecords?.get(file.id) ?? record;
            const attempts: FileReviewRecord['attempts'][number][] = [];
            let feedback: string | undefined;
            let checkpoint: ReviewCheckpoint | undefined;
            let finalizeDocument = false;
            let corrections = 0;
            const redaction = new ToolAllowance();
            redaction.register(context.configuration.selectedCredentials);
            for (let attempt = 1; attempt <= context.configuration.review.maxAttempts; attempt++) {
              if (corrections >= 1) break;
              if (checkpoint !== undefined) corrections++;
              if (reportExhausted) {
                record = { ...record, reason: 'Review report byte limit' };
                break;
              }
              if (attempt === 1)
                context.onFileStart?.({ fileId: file.id, path: file.newPath ?? file.oldPath ?? file.id });
              const tried:
                | { readonly ok: true; readonly result: CandidateValidationResult; readonly record: FileReviewRecord }
                | { readonly ok: false; readonly error: ReviewAttemptFailure } = yield* attemptFile(
                { capture, fileId: file.id },
                finalizeDocument ? { ...context, reviewTools: [] } : context,
                attempt,
                feedback,
                (interrupted) => {
                  context.onFileDone?.(
                    retain(file, {
                      ...record,
                      outcome: 'omitted',
                      reason: interrupted.error,
                      attempts: [...attempts, interrupted],
                    }),
                  );
                },
                checkpoint,
                (value) => {
                  // Never modify signed/native history or replay selected credentials in correction requests.
                  checkpoint = credentialSafeCheckpoint(value, redaction) ? value : undefined;
                },
              ).pipe(
                Effect.map((value) => ({ ok: true as const, ...value })),
                Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
              );
              if (tried.ok) {
                record = tried.record;
                attempts.push(...record.attempts);
                const diagnostic = record.attempts[0]?.failure;
                if (record.outcome !== 'omitted' || diagnostic?.retryable !== true || checkpoint === undefined) break;
                feedback = String(
                  redaction.redact(
                    reviewCorrectionFeedback(diagnostic, record.rejectedCandidates, record.attempts[0]?.nativeFinish),
                  ),
                );
              } else {
                const failed: ReviewAttempt = tried.error.attempt;
                attempts.push(failed);
                record = { ...record, reason: failed.error };
                if (failed.failure?.retryable !== true) break;
                if (
                  [
                    'model-output-schema',
                    'document-invalid',
                    'impact-invalid',
                    'candidate-identity-invalid',
                    'conversation-tool',
                  ].includes(failed.failure.code)
                ) {
                  if (checkpoint === undefined) break;
                } else checkpoint = undefined;
                // Complete an already-generated document without another tool/analysis cycle.
                // Pending tool-result messages instead require the normal tool-argument repair path.
                finalizeDocument =
                  checkpoint !== undefined &&
                  checkpoint.messages.length === 0 &&
                  ['model-output-schema', 'document-invalid', 'candidate-identity-invalid'].includes(
                    failed.failure.code,
                  );
                feedback = String(redaction.redact(reviewCorrectionFeedback(failed.failure, [], failed.nativeFinish)));
              }
            }
            return retain(file, { ...record, attempts });
          }).pipe(Effect.tap((record) => Effect.sync(() => context.onFileDone?.(record)))),
        { concurrency: context.configuration.review.concurrency },
      );
      const findings = records.flatMap((record) =>
        record.findings.map((finding) => ({ ...finding, triggerFileId: record.fileId, triggerPath: record.path })),
      );
      const omitted = records.filter((record) => record.outcome === 'omitted').length;
      const captureIncomplete = (capture.coverage?.omittedRequiredSourceFiles ?? 0) > 0;
      const complete = context.blockedReason === undefined && omitted === 0 && !captureIncomplete;
      const semantic = reviewCoverage(context.bundle, records, context.related, complete, capture.coverage);
      const identity = capture.contextSnapshot;
      if (identity === undefined) return yield* Effect.fail(new Error('Missing capture identity'));
      return {
        version: 4,
        kind: 'local-review',
        status: complete ? 'completed' : context.blockedReason !== undefined ? 'failed' : 'incomplete',
        identity,
        runtime: {
          kind: 'direct-sdk-effect',
          bindings: context.configuration.bindings
            .filter((binding) => Object.values(context.configuration.roles).includes(binding.id))
            .map(({ id, driver, protocol, provider, model }) => ({ id, driver, protocol, provider, model })),
        },
        policy: { id: FILE_REVIEW_PROMPT_ID, digest: context.policy.digest },
        findingScope: context.configuration.review.findingScope,
        records,
        findings,
        synthesis: synthesizeReview(findings, { fileReviews: 25, inlineComments: 100 }),
        coverage: {
          ...semantic,
          complete,
          manifestFiles: context.bundle.manifest.files.length,
          reviewedFiles: records.length - omitted,
          omittedFiles: omitted,
          excludedFiles: context.bundle.manifest.files
            .filter((file) => !file.reviewed)
            .map((file) => ({
              fileId: file.id,
              path: file.newPath ?? file.oldPath ?? file.id,
              reason: file.exclusionReason ?? 'Excluded',
            })),
          capture: capture.coverage ?? null,
        },
        warmup: null,
        usage: yield* context.budget.snapshot(),
        cache: { status: 'disabled' },
        verification: 'disabled',
        limitations: [
          ...reviewLimitations(semantic),
          ...((capture.coverage?.omittedContextSourceFiles ?? 0) === 0
            ? []
            : [
                {
                  code: 'capture-context-omitted',
                  required: false,
                  message: `${capture.coverage?.omittedContextSourceFiles} unrelated context source files were omitted by capture limits. Dependency coverage is not exhaustive.`,
                },
              ]),
          ...(context.blockedReason === undefined
            ? []
            : [{ code: 'required-warmup-failed', required: true, message: context.blockedReason }]),
        ],
        verdict: derivePullRequestVerdict(findings, semantic),
        base: identity.base,
        head: identity.head,
        rejectedCandidates: records.flatMap((record) =>
          record.rejectedCandidates.map((candidate) => ({ ...candidate, fileId: record.fileId, path: record.path })),
        ),
        files: records.map((record) => ({
          fileId: record.fileId,
          path: record.path,
          outcome: record.outcome,
          findingIds: record.findings.map((finding) => finding.id),
          rejectedCandidates: record.rejectedCandidates.length,
        })),
        legacySummaryVersion: 4,
      };
    });
  }
}
