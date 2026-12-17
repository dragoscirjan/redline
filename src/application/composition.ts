import { Effect, Layer } from 'effect';
import { CodeContextProvider } from '../code-context/provider.ts';
import { McpClient } from '../mcp/client.ts';
import type { McpSession } from '../mcp/contracts.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import { ModelBindingResolver } from '../model-runtime/bindings.ts';
import { ModelConversation, type ConversationRunner } from '../model-runtime/conversation.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import type { ModelDriver } from '../model-runtime/types.ts';
import { OperationalEvents } from '../observability/service.ts';
import { loadReviewBundle } from '../review/bundle.ts';
import { ReviewEngine } from '../review/engine.ts';
import { staticHeadContext, type RelatedSpan } from '../review/head-context.ts';
import { loadReviewPolicy } from '../review/policy.ts';
import { FileReviewValidator } from '../review/report.ts';
import { ReviewReuseStore } from '../review/reuse.ts';
import { ReviewWriter } from '../review/writer.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { RunBudget, BudgetFailure, ToolAllowance } from './budget.ts';
import type { ReviewConfiguration } from './configuration.ts';
import { guardSelectedCredentials } from './credential-guard.ts';
import { reviewTools } from './review-tools.ts';
import { ReviewApplication, type ReviewProgressObserver, type ReviewRequest } from './review.ts';
import { WarmupService } from './warmup.ts';
export interface ReviewDependencies {
  readonly capture: Effect.Effect<CapturedRevision, Error>;
  readonly drivers: readonly ModelDriver[];
  readonly modelBinding: ModelBindingResolver;
  readonly conversation: ConversationRunner;
  readonly mcp: McpClient;
  readonly tools: ToolDispatcher;
  readonly warmup: WarmupService;
  readonly budget: RunBudget;
  readonly codeContext: CodeContextProvider;
  readonly engine: ReviewEngine;
  readonly writer: ReviewWriter;
  readonly reuse: ReviewReuseStore;
  readonly events: OperationalEvents;
}
export function createReviewLayer(
  configuration: ReviewConfiguration,
  dependencies: ReviewDependencies,
  progress?: ReviewProgressObserver,
): Layer.Layer<ReviewApplication, Error> {
  const notify: ReviewProgressObserver = (event) => {
    try {
      progress?.(event);
    } catch {
      // An optional presentation observer must not change review execution or results.
    }
  };
  const deps = {
    ...dependencies,
    drivers: dependencies.drivers.map((driver) => guardSelectedCredentials(driver, configuration.selectedCredentials)),
  };
  return Layer.succeed(ReviewApplication, {
    review: (request) =>
      Effect.gen(function* () {
        const outputDirectory = request.outputDirectory;
        if (outputDirectory === undefined) return yield* Effect.fail(new Error('Explicit output directory required'));
        const initial = yield* deps.budget.snapshot();
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const binding = yield* deps.modelBinding.resolve(configuration, deps.drivers);
            const driver = deps.drivers[0];
            if (driver === undefined) return yield* Effect.fail(new Error('No selected driver'));
            yield* deps.budget.check();
            notify({ kind: 'phase', phase: 'capture' });
            const captured = yield* Effect.acquireRelease(
              deps.capture.pipe(Effect.mapError(() => new Error('Git capture failed'))),
              (capture) => Effect.promise(() => capture.dispose()),
              { interruptible: true },
            );
            const bundle = yield* loadReviewBundle(captured).pipe(
              Effect.mapError(() => new Error('Invalid capture bundle')),
            );
            notify({
              kind: 'plan',
              files: bundle.manifest.files
                .filter((file) => file.reviewed)
                .map((file) => ({ fileId: file.id, path: file.newPath ?? file.oldPath ?? file.id })),
            });
            const policy = yield* loadReviewPolicy.pipe(Effect.mapError(() => new Error('Review policy unavailable')));
            const sessions = new Map<string, McpSession>();
            const toolContext = {
              capture: { ...captured, sourceHashes: bundle.sourceHashes },
              mcp: deps.mcp,
              sessions,
            };
            const progress = new Map<string, import('../review/types.ts').FileReviewRecord>();
            let warmup: import('../review/warmup-report.ts').WarmupReport | null = null;
            let related: ReadonlyMap<string, readonly RelatedSpan[]> = new Map();
            let tools: readonly import('../model-runtime/types.ts').ConversationTool[] = [];
            const engineContext = (blockedReason?: string) => ({
              configuration,
              binding,
              conversation: deps.conversation,
              conversationContext: { driver, tools: deps.tools, toolContext, budget: deps.budget },
              codeContext: deps.codeContext,
              validator: new FileReviewValidator(),
              budget: deps.budget,
              bundle,
              policy,
              related,
              reviewTools: tools,
              indexingReady: warmup?.indexing.ready === true,
              blockedReason,
              completedRecords: progress,
              onFileStart: (file: import('./review.ts').ReviewProgressFile) => notify({ kind: 'file-start', ...file }),
              onFileDone: (record: import('../review/types.ts').FileReviewRecord) => {
                const observed = progress.has(record.fileId);
                progress.set(record.fileId, record);
                if (!observed)
                  notify({ kind: 'file', fileId: record.fileId, path: record.path, outcome: record.outcome });
              },
            });
            const fallback = (reason: string, deadline: boolean) =>
              deps.engine.reviewChange(captured, engineContext(reason)).pipe(
                Effect.map((document) => ({
                  ...document,
                  status: deadline ? ('deadline-exhausted' as const) : ('failed' as const),
                  warmup,
                })),
              );
            const work = Effect.gen(function* () {
              const warmupToolAllowance = yield* ToolAllowance.make('warmup', configuration.warmup.maxToolCalls);
              notify({ kind: 'phase', phase: 'warmup' });
              for (const server of configuration.mcp) {
                const credentials = Object.fromEntries(
                  Object.entries(server.transport.credentials).map(([key, reference]) => [
                    key,
                    configuration.selectedCredentials[reference] ?? '',
                  ]),
                );
                const session = yield* deps.mcp
                  .connect({ ...server, transport: { ...server.transport, credentials } })
                  .pipe(Effect.catch(() => Effect.succeed(undefined)));
                if (session !== undefined) sessions.set(server.id, session);
              }
              const selected = configuration.model;
              warmup = yield* deps.warmup
                .run(
                  {
                    binding,
                    controls: selected.controls,
                    outputMode: configuration.outputMode,
                    components: configuration.warmup.components,
                    indexing: configuration.warmup.indexing,
                  },
                  {
                    driver,
                    conversation: deps.conversation,
                    tools: deps.tools,
                    toolContext,
                    budget: deps.budget,
                    toolAllowance: warmupToolAllowance,
                    secrets: Object.values(configuration.selectedCredentials),
                  },
                )
                .pipe(Effect.catch(() => Effect.succeed(null)));
              const blockedReason =
                warmup?.gate === 'ready' &&
                !deps.mcp.readiness().requiredCapabilityFailure &&
                !configuration.mcp.some((server) => server.required && !sessions.has(server.id))
                  ? undefined
                  : warmup?.model.status === 'invalid'
                    ? warmup.model.failure === 'output-schema'
                      ? 'The model startup response did not match the required format. No file reviews started. Inspect warmup.json before retrying.'
                      : 'The model returned an invalid startup response. No file reviews started. Inspect warmup.json before retrying.'
                    : warmup?.model.status === 'failed'
                      ? warmup.model.failure === 'warmup-tool-calls'
                        ? 'Warmup tool-call allowance exhausted. No file reviews started. Inspect warmup.json for the scoped limit.'
                        : warmup.model.failure === 'credential-exposure'
                          ? 'The credential guard rejected unsafe startup data. No file reviews started. Inspect warmup.json; do not copy credentials into prompts.'
                          : 'The model startup request failed. No file reviews started. Inspect warmup.json and check the provider connection before retrying.'
                      : 'A required startup or tool check failed. No file reviews started. Check startup diagnostics and required tool configuration.';
              related = yield* staticHeadContext(bundle);
              tools =
                blockedReason === undefined
                  ? yield* reviewTools(
                      toolContext,
                      deps.budget,
                      new Set(configuration.mcp.filter((server) => server.required).map((server) => server.id)),
                      warmupToolAllowance,
                    )
                  : [];
              notify({ kind: 'phase', phase: 'review' });
              const document = yield* deps.engine.reviewChange(captured, engineContext(blockedReason));
              return {
                ...document,
                warmup,
                limitations: [
                  ...document.limitations,
                  ...deps.mcp
                    .readiness()
                    .warnings.map((message) => ({ code: 'tool-warning', required: false, message })),
                ],
              };
            });
            // Reserve finalization inside the original run allowance, never by extending its deadline.
            const remaining = (yield* deps.budget.snapshot()).remainingMs;
            const reserve = Math.min(1000, Math.max(1, configuration.run.timeoutMs / 10));
            const document =
              remaining <= reserve
                ? yield* fallback('Run deadline exhausted', true)
                : yield* work.pipe(
                    Effect.timeoutOrElse({
                      duration: Math.floor(remaining - reserve),
                      orElse: () => fallback('Run deadline exhausted', true),
                    }),
                    Effect.catch((error) =>
                      fallback(
                        error instanceof BudgetFailure
                          ? error.diagnostic?.scope === 'warmup'
                            ? error.message
                            : 'Run budget exhausted'
                          : 'Review preparation failed',
                        error instanceof BudgetFailure && error.code === 'deadline',
                      ),
                    ),
                  );
            notify({ kind: 'phase', phase: 'artifacts' });
            const artifacts = yield* deps.writer.write(
              document,
              { outputDirectory, capture: captured, bundle },
              { secrets: configuration.selectedCredentials },
            );
            return {
              status: document.status,
              outputDirectory,
              projection: artifacts.projection,
              provenanceSha256: artifacts.provenanceSha256,
            };
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: initial.remainingMs,
            orElse: () => Effect.succeed({ status: 'deadline-exhausted' as const, outputDirectory }),
          }),
          Effect.onInterrupt(() => deps.budget.cancel()),
        );
      }),
  });
}
/** Local startup only. No configuration or credential discovery occurs here. */
export function createLocalReviewLayer(
  configuration: ReviewConfiguration,
  request: ReviewRequest,
  environment: NodeJS.ProcessEnv,
  progress?: ReviewProgressObserver,
): Layer.Layer<ReviewApplication, Error> {
  return Layer.unwrap(
    Effect.gen(function* () {
      if (request.outputDirectory === undefined)
        return yield* Effect.fail(new Error('Explicit output directory required'));
      const budget = yield* RunBudget.make(configuration.run);
      return createReviewLayer(
        configuration,
        {
          capture: new GitRevisionSource(
            { ...request, outputDirectory: request.outputDirectory },
            { PATH: environment.PATH, SystemRoot: environment.SystemRoot },
          ).captureEffect(),
          drivers: [new OpenAiDriver()],
          modelBinding: new ModelBindingResolver(configuration.selectedCredentials),
          conversation: new ModelConversation(),
          mcp: new McpClient({ profile: 'local' }),
          tools: new ToolDispatcher(),
          warmup: new WarmupService(),
          budget,
          codeContext: new CodeContextProvider(),
          engine: new ReviewEngine(),
          writer: new ReviewWriter(),
          reuse: new ReviewReuseStore(),
          events: new OperationalEvents(),
        },
        progress,
      );
    }),
  );
}
