import { Effect, type Layer, type Scope } from 'effect';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { CodeContextProvider, type CodeContextResult } from '../code-context/provider.ts';
import { EditorClient } from '../editor/client.ts';
import { McpClient } from '../mcp/client.ts';
import { ToolDispatcher, type ReviewToolResult } from '../mcp/tools.ts';
import { ModelBindingResolver } from '../model-runtime/bindings.ts';
import { ModelConversation, type ConversationRunner } from '../model-runtime/conversation.ts';
import { AnthropicDriver } from '../model-runtime/drivers/anthropic.ts';
import { GeminiDriver } from '../model-runtime/drivers/gemini.ts';
import { fixtureBinding, fixtureRequest } from '../model-runtime/model.fixture.ts';
import type { ConversationResult } from '../model-runtime/types.ts';
import { OperationalEvents } from '../observability/service.ts';
import { AzureDevOpsPublisher } from '../publish/azure-devops.ts';
import { BitbucketCloudPublisher } from '../publish/bitbucket-cloud.ts';
import { ForgejoGiteaPublisher } from '../publish/forgejo-gitea.ts';
import { GitHubPublisher } from '../publish/github.ts';
import { GitLabPublisher } from '../publish/gitlab.ts';
import { PublicationService, type PublicationDependencies } from '../publish/service.ts';
import type { PublicationReceipt } from '../publish/types.ts';
import { formatCliReview } from '../reporter/cli/format.ts';
import { formatFileReview } from '../reporter/file/format.ts';
import { formatGitHubReview } from '../reporter/github/format.ts';
import { DiagnosticImporter, type ImportedDiagnostics } from '../review/diagnostics.ts';
import { ReviewEngine, type ReviewEngineContext } from '../review/engine.ts';
import { buildReviewPrompt } from '../review/policy.ts';
import { buildRemediation, renderSuggestion, type Remediation } from '../review/remediation.ts';
import { FileReviewValidator, parseFileReviewDocument, type FileReviewDocument } from '../review/report.ts';
import type { CandidateValidationResult } from '../review/report.ts';
import { ReviewReuseStore } from '../review/reuse.ts';
import { synthesizeReview } from '../review/synthesis.ts';
import type { ReviewDocument, ValidatedFinding } from '../review/types.ts';
import { ReviewWriter } from '../review/writer.ts';
import { JujutsuRevisionSource } from '../revision-source/jujutsu.ts';
import { MercurialRevisionSource } from '../revision-source/mercurial.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { ReviewRpcService, type RpcRunHandle } from '../rpc/service.ts';
import { createReviewLayer } from './composition.ts';
import type { ReviewDependencies } from './composition.ts';
import { localConfiguration } from './configuration.fixture.ts';
import {
  loadConfiguration,
  parseConfiguration as parseConfigurationEffect,
  validateOfflineProfile,
} from './configuration.ts';
const parseConfiguration = (...args: Parameters<typeof parseConfigurationEffect>) =>
  Effect.runSync(parseConfigurationEffect(...args));
import type { ReviewApplication } from './review.ts';
import { WarmupService, type WarmupReport } from './warmup.ts';

describe('architecture prototypes', () => {
  it.each([
    ['RPC initialization', () => new ReviewRpcService().initialize(undefined)],
    ['RPC result queries', () => new ReviewRpcService().query(undefined)],
    ['RPC cancellation', () => new ReviewRpcService().cancel(undefined)],
    ['RPC shutdown', () => new ReviewRpcService().shutdown()],
    ['editor connection', () => Effect.scoped(new EditorClient().connect(undefined))],
    ['editor review start', () => Effect.scoped(new EditorClient().start(undefined, undefined))],
    ['editor result queries', () => new EditorClient().query(undefined, undefined)],
    ['editor cancellation', () => new EditorClient().cancel(undefined, undefined)],
    ['evidence navigation', () => new EditorClient().navigate(undefined)],
    ['suggestion application', () => new EditorClient().applySuggestion(undefined)],
  ] as const)('does not activate %s from an unfinished client/service', async (_name, operation) => {
    await expect(Effect.runPromise(operation())).rejects.toThrow('Not implemented');
  });
  it.each([
    ['Jujutsu', new JujutsuRevisionSource(undefined)],
    ['Mercurial', new MercurialRevisionSource(undefined)],
  ] as const)('does not fabricate a %s capture or fall back to Git', async (_name, source) => {
    await expect(source.capture(new AbortController().signal)).rejects.toThrow('Not implemented');
  });
  it('preserves scoped RPC starts and the existing revision-source result seam', () => {
    expect(new ReviewRpcService().start).toBeTypeOf('function');
    expectTypeOf<ReviewRpcService['start']>().returns.toEqualTypeOf<Effect.Effect<RpcRunHandle, Error, Scope.Scope>>();
    expectTypeOf<JujutsuRevisionSource['capture']>().returns.toEqualTypeOf<Promise<CapturedRevision>>();
    expectTypeOf<MercurialRevisionSource['capture']>().returns.toEqualTypeOf<Promise<CapturedRevision>>();
  });

  const publishers = [
    ['GitHub', new GitHubPublisher()],
    ['Forgejo/Gitea', new ForgejoGiteaPublisher()],
    ['GitLab', new GitLabPublisher()],
    ['Bitbucket Cloud', new BitbucketCloudPublisher()],
    ['Azure DevOps', new AzureDevOpsPublisher()],
  ] as const;
  it.each(publishers)('does not report an observed %s head from an unfinished adapter', async (_name, publisher) => {
    await expect(Effect.runPromise(publisher.currentHead(undefined))).rejects.toThrow('Not implemented');
  });
  it.each(publishers)('does not claim a %s file review was published', async (_name, publisher) => {
    await expect(Effect.runPromise(publisher.publishFileReview(undefined, undefined))).rejects.toThrow(
      'Not implemented',
    );
  });
  it.each(publishers)('does not claim a %s managed summary was updated', async (_name, publisher) => {
    await expect(Effect.runPromise(publisher.upsertSummary(undefined, '', ''))).rejects.toThrow('Not implemented');
  });
  it.each([
    ['CLI', formatCliReview],
    ['file', formatFileReview],
    ['GitHub', formatGitHubReview],
  ] as const)('rejects missing core-validated input for the %s report projection', (_name, format) => {
    const result = Effect.runSync(Effect.result(Reflect.apply(format, undefined, [undefined])));
    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { message: 'Expected a core-validated review projection' },
    });
  });
  it('keeps publication replay separate from model and tool dependencies', async () => {
    await expect(
      Effect.runPromise(
        Reflect.apply(PublicationService.prototype.publish, new PublicationService(), [
          undefined,
          undefined,
          undefined,
          {
            artifacts: new ReviewWriter(),
            publisher: new GitHubPublisher(),
            events: new OperationalEvents(),
          },
        ]),
      ),
    ).rejects.toThrow('Not implemented');
    expectTypeOf<PublicationService['publish']>().returns.toEqualTypeOf<Effect.Effect<PublicationReceipt, Error>>();
    expectTypeOf<ReviewDependencies>().not.toHaveProperty('publisher');
    expectTypeOf<PublicationDependencies>().not.toHaveProperty('drivers');
    expectTypeOf<PublicationDependencies>().not.toHaveProperty('mcp');
  });

  it.each([
    ['artifact replay reads', () => new ReviewWriter().read(undefined, undefined)],
    ['cache lookup', () => new ReviewReuseStore().lookup(undefined, undefined)],
    [
      'cache persistence',
      (): Effect.Effect<unknown, Error> =>
        Reflect.apply(ReviewReuseStore.prototype.persist, new ReviewReuseStore(), [undefined, undefined, undefined]),
    ],
    ['operational logging', () => new OperationalEvents().record(undefined)],
    ['telemetry export', () => new OperationalEvents().exportTelemetry(undefined, undefined)],
  ] as const)('does not perform %s before implementation', async (_name, operation) => {
    await expect(Effect.runPromise(operation())).rejects.toThrow('Not implemented');
  });
  it('keeps prompt inputs explicit and preserves the shared scoped engine contracts', () => {
    expect(buildReviewPrompt).toThrow();
    expectTypeOf<typeof buildReviewPrompt>().parameter(0).toEqualTypeOf<import('../review/types.ts').FileReviewInput>();
    expectTypeOf<ReviewEngine['reviewFile']>().returns.toEqualTypeOf<
      Effect.Effect<CandidateValidationResult, Error, Scope.Scope>
    >();
    expectTypeOf<ReviewEngine['reviewChange']>().returns.toEqualTypeOf<
      Effect.Effect<ReviewDocument, Error, Scope.Scope>
    >();
    expectTypeOf<WarmupService['run']>().returns.toEqualTypeOf<Effect.Effect<WarmupReport, Error, Scope.Scope>>();
    expectTypeOf<DiagnosticImporter['importSarif']>().returns.toEqualTypeOf<
      Effect.Effect<ImportedDiagnostics, Error>
    >();
    expectTypeOf<typeof createReviewLayer>().returns.toEqualTypeOf<Layer.Layer<ReviewApplication, Error>>();
  });

  it('parses candidate documents but requires authoritative context for validation', () => {
    expect(() => parseFileReviewDocument('')).toThrow('not valid JSON');
    const document = parseFileReviewDocument(
      JSON.stringify({
        version: 4,
        fileId: '000001',
        outcome: 'clean',
        findings: [],
        contextRequests: [],
      }),
    );
    expect(document.outcome).toBe('clean');
    expect(() =>
      Reflect.apply(FileReviewValidator.prototype.validateCandidates, new FileReviewValidator(), [document, undefined]),
    ).toThrow('identity');
  });

  it('keeps pure empty projections separate from a completed review', () => {
    expect(renderSuggestion([], [])).toBe('');
    expect(synthesizeReview([], { fileReviews: 25, inlineComments: 100 })).toMatchObject({
      version: 1,
      groups: [],
      decisions: [],
    });
  });
  it('does not validate a clean document without authoritative capture identity', () => {
    const document: FileReviewDocument = {
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      reason: undefined,
      findings: [],
      candidateIndices: [],
      rejectedCandidates: [],
      contextRequests: [],
    };
    expect(() =>
      Reflect.apply(FileReviewValidator.prototype.validateCandidates, new FileReviewValidator(), [document, undefined]),
    ).toThrow('identity');
    expectTypeOf<FileReviewValidator['validateFinding']>().returns.toEqualTypeOf<ValidatedFinding>();
    expectTypeOf<typeof buildRemediation>().returns.toEqualTypeOf<Promise<Remediation>>();
  });

  it('rejects malformed MCP configuration and fabricated sessions without connecting', async () => {
    const client = new McpClient({ profile: 'local' });
    await expect(Effect.runPromise(Effect.scoped(client.connect(undefined)))).rejects.toThrow('MCP invalid-json');
    await expect(Effect.runPromise(client.listTools(undefined))).rejects.toThrow('MCP invalid-session');
    await expect(Effect.runPromise(client.callTool(undefined, undefined))).rejects.toThrow('MCP invalid-session');
  });
  it('keeps tool and conversation lifecycles scoped and context resolution provider-neutral', () => {
    expect(new CodeContextProvider().resolve).toBeTypeOf('function');
    expectTypeOf<ToolDispatcher['call']>().returns.toEqualTypeOf<Effect.Effect<ReviewToolResult, Error, Scope.Scope>>();
    expectTypeOf<ModelConversation['run']>().returns.toEqualTypeOf<
      Effect.Effect<ConversationResult, Error, Scope.Scope>
    >();
    expectTypeOf<ConversationRunner['run']>().returns.toEqualTypeOf<
      Effect.Effect<ConversationResult, Error, Scope.Scope>
    >();
    expectTypeOf<ReviewDependencies['conversation']>().toEqualTypeOf<ConversationRunner>();
    expectTypeOf<ReviewEngineContext['conversation']>().toEqualTypeOf<ConversationRunner>();
    expectTypeOf<CodeContextProvider['resolve']>().returns.toEqualTypeOf<Effect.Effect<CodeContextResult, Error>>();
  });

  it('does not accept undecided configuration as a validated configuration', () => {
    expect(() => parseConfiguration(undefined)).toThrow('Invalid local review configuration');
  });
  it('fails closed on invalid startup while preserving explicit credential-free bindings', async () => {
    const configuration = parseConfiguration(localConfiguration());
    await expect(
      Effect.runPromise(loadConfiguration({ path: 'relative', repository: '/unused', environment: {} })),
    ).rejects.toThrow('configuration');
    await expect(Effect.runPromise(validateOfflineProfile(configuration))).rejects.toThrow('Not implemented');
    await expect(Effect.runPromise(new ModelBindingResolver().resolve(configuration, []))).rejects.toThrow(
      'credential',
    );
    await expect(Effect.runPromise(new ModelBindingResolver().resolveCredential({ kind: 'none' }))).resolves.toEqual({
      kind: 'none',
    });
  });

  const drivers = [
    ['Anthropic', new AnthropicDriver()],
    ['Gemini', new GeminiDriver()],
  ] as const;
  it.each(drivers)('keeps %s generation unfinished instead of returning a fake response', async (_name, driver) => {
    await expect(Effect.runPromise(driver.generate(fixtureBinding(), fixtureRequest()))).rejects.toThrow(
      'Not implemented',
    );
  });
  it.each(drivers)('does not advertise %s capabilities before implementation', async (_name, driver) => {
    await expect(Effect.runPromise(driver.capabilities(fixtureBinding()))).rejects.toThrow('Not implemented');
  });
});
