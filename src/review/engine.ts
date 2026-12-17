import { posix } from 'node:path';
import { Effect, type Scope } from 'effect';
import { ToolAllowance as ToolCallAllowance, type RunBudget } from '../application/budget.ts';
import type { ReviewConfiguration } from '../application/configuration.ts';
import type { CodeContextProvider } from '../code-context/provider.ts';
import { credentialRedactionValues, ToolAllowance } from '../mcp/contracts.ts';
import type { ToolDispatcher } from '../mcp/tools.ts';
import { json } from '../model-runtime/contracts.ts';
import type { ConversationRunner, ConversationContext } from '../model-runtime/conversation.ts';
import { exposesCredential } from '../model-runtime/credential.ts';
import { compileModelSchema } from '../model-runtime/output.ts';
import type { ConversationCheckpoint, ConversationTool, ResolvedModelBinding } from '../model-runtime/types.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import {
  attemptDiagnostic,
  boundary,
  documentBoundary,
  ReviewAttemptFailure,
  safeNativeFinish,
  sourceBoundary,
} from './attempt.ts';
import { authorityDigest, isRecord, loadAuthoritativeContext, type ReviewBundle } from './bundle.ts';
import { parseChangedLines } from './changed-lines.ts';
import { derivePullRequestVerdict, reviewCoverage, reviewLimitations } from './coverage.ts';
import { DIRECT_REVIEW_GENERATION_SCHEMA } from './generation-schema.ts';
import type { RelatedSpan } from './head-context.ts';
import {
  reviewCitationCandidates,
  parseImpactCandidate,
  validateImpact,
  type CandidateCitationContext,
} from './impact.ts';
import { buildReviewPrompt, FILE_REVIEW_PROMPT_ID, type ReviewPolicy } from './policy.ts';
import { buildRemediation } from './remediation.ts';
import type { CandidateValidationResult, FileReviewValidator } from './report.ts';
import { reviewCorrectionFeedback } from './retry-feedback.ts';
import { citationCorrections, SourceEvidenceFailure, type CitationCorrection } from './source-evidence.ts';
import { synthesizeReview } from './synthesis.ts';
import type {
  AuthoritativeReviewContext,
  FileReviewInput,
  FileReviewRecord,
  ReviewDocument,
  PublishedFinding,
  ReviewAttempt,
} from './types.ts';

interface ReviewCheckpoint extends ConversationCheckpoint {
  readonly indexQueryObserved: boolean;
}
interface CapturedPath {
  readonly path: string;
  readonly directory: readonly string[];
  readonly extension: string;
  readonly changed: boolean;
}
const capturedPaths = new WeakMap<ReviewBundle, readonly CapturedPath[]>();
function* capturedTextFiles(bundle: ReviewBundle, currentPath: string): IterableIterator<string> {
  let indexed = capturedPaths.get(bundle);
  if (indexed === undefined) {
    const paths: string[] = [];
    for (const key of bundle.sourceHashes.keys()) {
      const [revision, path]: unknown[] = JSON.parse(key);
      if (revision === bundle.manifest.head && typeof path === 'string') paths.push(path);
    }
    const changed = new Set(bundle.manifest.files.map((file) => file.newPath));
    indexed = paths.sort().map((path) => ({
      path,
      directory: posix.dirname(path).split('/'),
      extension: posix.extname(path),
      changed: changed.has(path),
    }));
    capturedPaths.set(bundle, indexed);
  }
  const directory = posix.dirname(currentPath).split('/');
  const extension = posix.extname(currentPath);
  const ranks = new Map<number, string[]>();
  for (const entry of indexed) {
    let shared = 0;
    while (shared < directory.length && entry.directory[shared] === directory[shared]) shared++;
    const priority = entry.path === currentPath ? 2 : entry.changed ? 1 : 0;
    const rank = priority * (directory.length + 1) * 2 + shared * 2 + Number(entry.extension === extension);
    const group = ranks.get(rank);
    if (group === undefined) ranks.set(rank, [entry.path]);
    else group.push(entry.path);
  }
  // Each group keeps the cached lexical order; consumers stop at the existing prompt byte bound.
  for (const rank of [...ranks.keys()].sort((a, b) => b - a)) yield* ranks.get(rank)!;
}

/** Recognize protocol misuse for correction only. Content is never dispatched as a tool call. */
const hasCapturedToolPlan = Effect.fnUntraced(function* (value: unknown, tools: readonly ConversationTool[]) {
  if (!isRecord(value)) return false;
  if (
    ['version', 'fileId', 'reason', 'outcome', 'findings', 'impactAnalysis', 'contextRequests'].some(
      (key) => key in value,
    )
  )
    return false;
  const argumentsOnly =
    Object.keys(value).length === 3 && 'path' in value && 'startLine' in value && 'endLine' in value;
  for (const tool of tools) {
    if (tool.route.kind !== 'capture') continue;
    const args =
      value.name === tool.definition.name && isRecord(value.input)
        ? value.input
        : argumentsOnly && tool.route.name === 'read_file'
          ? value
          : undefined;
    if (args === undefined) continue;
    const validate = yield* compileModelSchema(tool.definition.parameters).pipe(Effect.orElseSucceed(() => undefined));
    if (validate !== undefined && validate(args)) return true;
  }
  return false;
});

function capturedCitationData(
  authority: AuthoritativeReviewContext,
  context: CandidateCitationContext,
): readonly CitationCorrection[] {
  const changed = parseChangedLines(authority.diff, 'Authoritative diff');
  return citationCorrections(
    [
      ...context.citations,
      ...context.triggers.map(({ trigger: finding, index }) => ({
        target: `findings[${index}].trigger`,
        evidence: {
          role: 'impact-path' as const,
          revision: finding.side === 'RIGHT' ? authority.head : authority.base,
          path:
            (finding.side === 'RIGHT'
              ? (authority.file.newPath ?? authority.file.oldPath)
              : (authority.file.oldPath ?? authority.file.newPath)) ?? '',
          startLine: finding.startLine,
          endLine: finding.endLine,
          evidence: finding.evidence,
        },
        side: finding.side,
        changedLines: finding.side === 'RIGHT' ? changed.right : changed.left,
      })),
    ],
    authority,
  );
}

function credentialSafeCheckpoint(
  value: ConversationCheckpoint,
  redaction: ToolAllowance,
  credentials: Readonly<Record<string, string>>,
): boolean {
  try {
    const native = json(JSON.parse(value.continuation.state), 'invalid-response');
    const retained = [native, value.messages, value.rejectedCandidate];
    if (credentialRedactionValues(credentials).some((secret) => exposesCredential(retained, secret))) return false;
    return JSON.stringify(redaction.redact(retained)) === JSON.stringify(retained);
  } catch {
    return false;
  }
}
export interface ReviewEngineContext {
  readonly configuration: ReviewConfiguration;
  readonly binding: ResolvedModelBinding;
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
    onCitationCorrections?: (corrections: readonly CitationCorrection[]) => void,
  ) {
    return Effect.suspend(() => {
      const started = performance.now();
      let configuredTimeout: number | null = null;
      let nativeFinish: string | null = null;
      let usage: ReviewAttempt['usage'] = null;
      let observed = false;
      let modelResponded = false;
      let modelRequests = 0;
      const execute = Effect.gen(function* () {
        yield* context.budget.check();
        const binding = context.binding;
        const selected = context.configuration.model;
        const authority = yield* loadAuthoritativeContext(
          context.bundle,
          input.fileId,
          context.configuration.review.findingScope,
          [],
        ).pipe(Effect.mapError((error) => sourceBoundary('source', error)));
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
              capturedTextFiles: capturedTextFiles(
                context.bundle,
                authority.file.newPath ?? authority.file.oldPath ?? '',
              ),
              capturedSourceTools: binding.capabilities.tools
                ? context.reviewTools
                    .filter((tool) => tool.route.kind === 'capture')
                    .map((tool) => tool.definition.name)
                : [],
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
            onModelRequest: () => {
              modelRequests++;
            },
            onModelObservation: (observation) => {
              nativeFinish = safeNativeFinish(observation.nativeFinish);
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
                  const sum = before == null || current == null ? null : before + current;
                  return [field, sum === null || !Number.isSafeInteger(sum) ? null : sum];
                }),
              ) as NonNullable<ReviewAttempt['usage']>;
              observed = true;
            },
          },
        );
        nativeFinish = safeNativeFinish(candidate.nativeFinish);
        if (candidate.requiredCapabilityFailure)
          return yield* Effect.fail(boundary('conversation', 'required-capability-unavailable'));
        const parsed = yield* Effect.try({
          try: () => {
            const redaction = new ToolAllowance();
            redaction.register(context.configuration.selectedCredentials);
            return parseImpactCandidate(redaction.redact(candidate.candidate));
          },
          catch: documentBoundary,
        });
        const { document, impact, additionalCitations, rejectedTriggers } = parsed;
        const resolved = yield* loadAuthoritativeContext(
          context.bundle,
          input.fileId,
          context.configuration.review.findingScope,
          document.findings,
          [...impact.callers, ...additionalCitations.map((citation) => citation.evidence)],
        ).pipe(Effect.mapError((error) => sourceBoundary('evidence', error)));
        if (authorityDigest(authority) !== authorityDigest(resolved))
          return yield* Effect.fail(boundary('source', 'source-changed'));
        onCitationCorrections?.(
          capturedCitationData(resolved, {
            citations: [
              ...impact.callers.map((evidence, index) => ({ target: `impactAnalysis.callers[${index}]`, evidence })),
              ...additionalCitations,
              ...document.findings.flatMap((finding, index) =>
                finding.supportingEvidence.map((evidence, supportingIndex) => ({
                  target: `findings[${document.candidateIndices[index]}].supportingEvidence[${supportingIndex}]`,
                  evidence,
                })),
              ),
            ],
            triggers: [
              ...document.findings.map((trigger, position) => {
                const index = document.candidateIndices[position];
                if (index === undefined) throw new Error('Review candidate index unavailable');
                return { trigger, index };
              }),
              ...rejectedTriggers,
            ],
          }),
        );
        const impactAnalysis = yield* Effect.try({
          try: () =>
            validateImpact(
              impact,
              resolved,
              context.indexingReady === true,
              indexQueryObserved,
              indexing.mode === 'selected',
            ),
          catch: (error) =>
            boundary(
              'impact',
              error instanceof SourceEvidenceFailure ? `impact-caller-${error.code}` : 'impact-invalid',
              true,
            ),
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
                      : document.outcome !== 'omitted' && document.contextRequests.length > 0
                        ? { stage: 'document' as const, code: 'document-context-requests', retryable: true }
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
        modelRequests,
        maxOutputTokens: context.configuration.model.controls.maxOutputTokens,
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
    return ToolCallAllowance.make('file', context.configuration.review.maxToolCallsPerFile).pipe(
      Effect.flatMap((toolAllowance) =>
        this.attempt(
          input,
          {
            ...context,
            conversationContext: { ...context.conversationContext, toolAllowance },
          },
          1,
        ),
      ),
      Effect.map((value) => value.result),
    );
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
            ...omittedFile(file, context.binding.id, 'Review report byte limit'),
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
            let record = omittedFile(file, context.binding.id, context.blockedReason ?? 'Review did not start');
            if (context.blockedReason !== undefined) return context.completedRecords?.get(file.id) ?? record;
            const toolAllowance = yield* ToolCallAllowance.make(
              'file',
              context.configuration.review.maxToolCallsPerFile,
            );
            const fileContext = { ...context, conversationContext: { ...context.conversationContext, toolAllowance } };
            const attempts: FileReviewRecord['attempts'][number][] = [];
            let feedback: string | undefined;
            let checkpoint: ReviewCheckpoint | undefined;
            let finalizeDocument = false;
            let captureProtocolCorrection = false;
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
              let citationData: readonly CitationCorrection[] = [];
              const tried:
                | { readonly ok: true; readonly result: CandidateValidationResult; readonly record: FileReviewRecord }
                | { readonly ok: false; readonly error: ReviewAttemptFailure } = yield* attemptFile(
                { capture, fileId: file.id },
                finalizeDocument
                  ? { ...fileContext, reviewTools: [] }
                  : captureProtocolCorrection
                    ? {
                        ...fileContext,
                        reviewTools: context.reviewTools.filter((tool) => tool.route.kind === 'capture'),
                      }
                    : fileContext,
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
                  checkpoint = credentialSafeCheckpoint(value, redaction, context.configuration.selectedCredentials)
                    ? value
                    : undefined;
                },
                (value) => {
                  citationData = value;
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
                    reviewCorrectionFeedback(
                      diagnostic,
                      record.rejectedCandidates,
                      record.attempts[0]?.nativeFinish,
                      citationData,
                      file.id,
                    ),
                  ),
                );
              } else {
                const failed: ReviewAttempt = tried.error.attempt;
                attempts.push(failed);
                record =
                  failed.failure?.code === 'capture-changed'
                    ? omittedFile(file, record.bindingId, failed.error ?? 'capture-changed')
                    : { ...record, reason: failed.error };
                if (failed.failure?.retryable !== true) break;
                if (
                  failed.failure.stage === 'impact' ||
                  failed.failure.stage === 'document' ||
                  [
                    'model-output-schema',
                    'document-invalid',
                    'candidate-identity-invalid',
                    'conversation-tool',
                  ].includes(failed.failure.code)
                ) {
                  if (checkpoint === undefined) break;
                } else checkpoint = undefined;
                if (checkpoint === undefined) {
                  feedback =
                    failed.failure.code === 'model-incomplete' && failed.nativeFinish === 'length'
                      ? 'The output was truncated. Return a shorter complete document within the same output allowance.'
                      : undefined;
                  continue;
                }
                if (citationData.length === 0 && checkpoint?.rejectedCandidate !== undefined) {
                  const rejectedCandidate = checkpoint.rejectedCandidate;
                  const citations = yield* Effect.try(() => reviewCitationCandidates(rejectedCandidate)).pipe(
                    Effect.orElseSucceed(() => ({ citations: [], triggers: [] })),
                  );
                  if (citations.citations.length > 0 || citations.triggers.length > 0) {
                    citationData = yield* Effect.gen(function* () {
                      yield* context.budget.check();
                      return yield* loadAuthoritativeContext(
                        context.bundle,
                        file.id,
                        context.configuration.review.findingScope,
                        [],
                        citations.citations.map((citation) => citation.evidence),
                      )
                        .pipe(Effect.mapError(() => boundary('evidence', 'citation-context-unavailable')))
                        .pipe(
                          Effect.map((authority) => capturedCitationData(authority, citations)),
                          Effect.orElseSucceed(() => []),
                        );
                    }).pipe(
                      Effect.onInterrupt(() =>
                        Effect.sync(() =>
                          context.onFileDone?.(
                            retain(file, { ...record, outcome: 'omitted', attempts: [...attempts] }),
                          ),
                        ),
                      ),
                    );
                  }
                }
                captureProtocolCorrection =
                  failed.failure.code === 'model-output-schema' &&
                  checkpoint !== undefined &&
                  context.binding.capabilities.tools &&
                  (yield* hasCapturedToolPlan(checkpoint.rejectedCandidate, context.reviewTools));
                // Document finalization stays tool-free. Protocol repair can reoffer only existing capture routes.
                // Neither path executes or converts the rejected content into a call.
                finalizeDocument =
                  !captureProtocolCorrection &&
                  checkpoint !== undefined &&
                  checkpoint.messages.length === 0 &&
                  (failed.failure.stage === 'document' ||
                    ['model-output-schema', 'candidate-identity-invalid'].includes(failed.failure.code));
                feedback = String(
                  redaction.redact(
                    [
                      ...(captureProtocolCorrection
                        ? [
                            'Captured-tool protocol correction. Your final JSON is a captured-tool plan or arguments, not a review document. It has not been executed. Use an offered native captured-tool call if inspection is needed, then return the complete file-review envelope. Do not serialize a tool plan in final content or claim that inspection ran. Only the already offered read-only captured tools are available; the same correction and run budgets still apply.',
                          ]
                        : []),
                      reviewCorrectionFeedback(failed.failure, [], failed.nativeFinish, citationData, file.id),
                    ].join('\n'),
                  ),
                );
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
          bindings: [
            {
              id: context.binding.id,
              driver: context.binding.driver,
              protocol: context.binding.protocol,
              provider: context.binding.provider,
              model: context.binding.model,
            },
          ],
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
                  message: `${capture.coverage?.omittedContextSourceFiles} additional source file${capture.coverage?.omittedContextSourceFiles === 1 ? '' : 's'} exceeded the 128 KiB per-file capture limit. Related-code checks may miss dependencies.`,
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
