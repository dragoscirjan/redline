import { Effect, type Scope } from 'effect';
import type { RunBudget } from '../application/budget.ts';
import { BudgetFailure } from '../application/budget.ts';
import type { ReviewConfiguration } from '../application/configuration.ts';
import type { CodeContextProvider } from '../code-context/provider.ts';
import { ToolAllowance } from '../mcp/contracts.ts';
import type { ToolDispatcher } from '../mcp/tools.ts';
import type { ModelBindings } from '../model-runtime/bindings.ts';
import type { ConversationRunner, ConversationContext } from '../model-runtime/conversation.ts';
import type { ConversationTool, ModelDriver } from '../model-runtime/types.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { authorityDigest, loadAuthoritativeContext, type ReviewBundle } from './bundle.ts';
import { derivePullRequestVerdict, reviewCoverage, reviewLimitations } from './coverage.ts';
import { DIRECT_REVIEW_GENERATION_SCHEMA } from './generation-schema.ts';
import type { RelatedSpan } from './head-context.ts';
import { parseImpactCandidate, validateImpact } from './impact.ts';
import { buildReviewPrompt, FILE_REVIEW_PROMPT_ID, type ReviewPolicy } from './policy.ts';
import { buildRemediation } from './remediation.ts';
import type { CandidateValidationResult, FileReviewValidator } from './report.ts';
import { synthesizeReview } from './synthesis.ts';
import type { FileReviewInput, FileReviewRecord, ReviewDocument, PublishedFinding } from './types.ts';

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
const failure = (error: unknown): string =>
  error instanceof BudgetFailure ? `budget-${error.code}` : 'review-attempt-failed';
export function omittedFile(
  file: ReviewBundle['manifest']['files'][number],
  bindingId: string,
  reason: string,
): FileReviewRecord {
  return {
    version: 5,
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
  private attempt(input: FileReviewInput, context: ReviewEngineContext, attempt: number) {
    return Effect.gen(function* () {
      yield* context.budget.check();
      const binding = yield* context.bindings.resolve('review', context.configuration, context.drivers);
      const selected = context.configuration.bindings.find((item) => item.id === binding.id);
      if (selected === undefined) return yield* Effect.fail(new Error('Missing selected review binding'));
      const authority = yield* Effect.tryPromise({
        try: (signal) =>
          loadAuthoritativeContext(context.bundle, input.fileId, context.configuration.review.findingScope, [], signal),
        catch: () => new Error('Captured source unavailable'),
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
      let indexQueryObserved = false;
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
        catch: () => new Error('Review prompt unavailable'),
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
      const candidate = yield* context.conversation.run(
        binding,
        {
          version: 1,
          messages: prompt.messages,
          tools: binding.capabilities.tools ? context.reviewTools : [],
          output: {
            mode: context.configuration.outputMode,
            name: 'file_review',
            schema: DIRECT_REVIEW_GENERATION_SCHEMA,
          },
          ...selected.controls,
          limits: { ...selected.controls.limits, timeoutMs },
        },
        { ...context.conversationContext, tools: observedTools },
      );
      if (candidate.requiredCapabilityFailure) return yield* Effect.fail(new Error('Required tool capability failed'));
      const parsed = yield* Effect.try({
        try: () => {
          const redaction = new ToolAllowance();
          redaction.register(context.configuration.selectedCredentials);
          return parseImpactCandidate(redaction.redact(candidate.candidate));
        },
        catch: () => new Error('Invalid review candidate'),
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
        catch: () => new Error('Captured evidence unavailable'),
      });
      if (authorityDigest(authority) !== authorityDigest(resolved))
        return yield* Effect.fail(new Error('Captured source changed'));
      const impactAnalysis = yield* Effect.try({
        try: () =>
          validateImpact(
            impact,
            resolved,
            context.indexingReady === true,
            indexQueryObserved,
            indexing.mode === 'selected',
          ),
        catch: () => new Error('Invalid impact source evidence'),
      });
      const result = yield* Effect.try({
        try: () => context.validator.validateCandidates(document, resolved),
        catch: () => new Error('Invalid candidate identity'),
      });
      const findings: PublishedFinding[] = [];
      for (const finding of result.findings) {
        const validated = { ...finding };
        delete validated.suggestedChange;
        const remediation = yield* Effect.tryPromise({
          try: () => buildRemediation(finding, resolved),
          catch: () => new Error('Remediation failed'),
        });
        findings.push({ ...validated, ...remediation });
      }
      const incomplete =
        document.outcome === 'omitted' || result.rejectedCandidates.length > 0 || document.contextRequests.length > 0;
      return {
        result,
        record: {
          version: 5 as const,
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
          attempts: [{ number: attempt, timeoutMs, outcome: document.outcome }],
          context: {
            status: 'partial' as const,
            provider: 'static-head' as const,
            relatedSpans: context.related.get(input.fileId)?.length ?? 0,
          },
        },
      };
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
            for (let attempt = 1; attempt <= context.configuration.review.maxAttempts; attempt++) {
              if (reportExhausted) {
                record = { ...record, reason: 'Review report byte limit' };
                break;
              }
              if (attempt === 1)
                context.onFileStart?.({ fileId: file.id, path: file.newPath ?? file.oldPath ?? file.id });
              const tried = yield* attemptFile({ capture, fileId: file.id }, context, attempt).pipe(
                Effect.map((value) => ({ ok: true as const, ...value })),
                Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
              );
              if (tried.ok) {
                record = tried.record;
                attempts.push(...record.attempts);
                if (record.outcome !== 'omitted' || attempt === context.configuration.review.maxAttempts) break;
              } else {
                attempts.push({ number: attempt, timeoutMs: 0, outcome: 'omitted', error: failure(tried.error) });
                record = { ...record, reason: failure(tried.error) };
                if (tried.error instanceof BudgetFailure) break;
              }
            }
            record = { ...record, attempts };
            const bytes = Buffer.byteLength(JSON.stringify(record));
            if (retainedBytes + bytes > 4 * 1024 * 1024) {
              reportExhausted = true;
              return { ...omittedFile(file, context.configuration.roles.review, 'Review report byte limit'), attempts };
            }
            retainedBytes += bytes;
            return record;
          }).pipe(Effect.tap((record) => Effect.sync(() => context.onFileDone?.(record)))),
        { concurrency: context.configuration.review.concurrency },
      );
      const findings = records.flatMap((record) =>
        record.findings.map((finding) => ({ ...finding, triggerFileId: record.fileId, triggerPath: record.path })),
      );
      const omitted = records.filter((record) => record.outcome === 'omitted').length;
      const captureIncomplete = (capture.coverage?.omittedSourceFiles ?? 0) > 0;
      const complete = context.blockedReason === undefined && omitted === 0 && !captureIncomplete;
      const semantic = reviewCoverage(context.bundle, records, context.related, complete);
      const identity = capture.contextSnapshot;
      if (identity === undefined) return yield* Effect.fail(new Error('Missing capture identity'));
      return {
        version: 3,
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
