import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { execaSync } from 'execa';
import { CodeContextProvider } from '../code-context/provider.ts';
import { McpClient } from '../mcp/client.ts';
import { fixtureHttp } from '../mcp/http.fixture.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import { ModelBindingResolver } from '../model-runtime/bindings.ts';
import { ModelConversation } from '../model-runtime/conversation.ts';
import { responsesReply } from '../model-runtime/drivers/openai/wire.fixture.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import { OperationalEvents } from '../observability/service.ts';
import { ReviewEngine } from '../review/engine.ts';
import { ReviewReuseStore } from '../review/reuse.ts';
import { ReviewWriter } from '../review/writer.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import { RunBudget } from './budget.ts';
import { createLocalReviewLayer, createReviewLayer } from './composition.ts';
import { localConfiguration } from './configuration.fixture.ts';
import { loadConfiguration } from './configuration.ts';
import { ReviewApplication, type ReviewProgressObserver } from './review.ts';
import { claims } from './warmup.fixture.ts';
import { WarmupService } from './warmup.ts';

const cleanCandidate = { version: 4, fileId: '000001', outcome: 'clean', findings: [], contextRequests: [] };
export async function reviewFixture(
  candidate: unknown = cleanCandidate,
  options: {
    mcpMode?: string;
    delayReviewMs?: number;
    delayReviewForRequest?: (request: Readonly<Record<string, unknown>>) => number;
    onReview?: (root: string, repository: string) => Promise<void>;
    onReviewRequest?: (request: Readonly<Record<string, unknown>>) => void;
    omitImpact?: boolean;
    reviewToolValue?: unknown;
    reviewToolName?: string;
    reviewToolNameForRequest?: (request: Readonly<Record<string, unknown>>) => string | null;
    reviewToolArguments?: unknown;
    reviewToolBatchSize?: (request: Readonly<Record<string, unknown>>, fileId: string) => number;
    repeatReviewTools?: boolean;
    reviewToolIndex?: unknown;
    chatFields?: Readonly<Record<string, unknown>>;
    fenceWithoutJsonObject?: boolean;
    baseFiles?: Readonly<Record<string, string | Uint8Array>>;
    candidateForRequest?: (request: Readonly<Record<string, unknown>>, fileId: string) => unknown;
    reviewResponse?: Readonly<Record<string, unknown>>;
    reviewResponseForRequest?: (request: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>;
    reviewFailure?: { readonly status: number; readonly message: string };
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'redline-review-'));
  const repository = join(root, 'repository');
  await mkdir(repository);
  const environment = {
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@localhost',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@localhost',
    SELECTED_MODEL_KEY: 'synthetic-selected-token',
    TOOL_KEY: 'synthetic-tool-token',
  };
  const git = (...args: string[]) =>
    execaSync(
      'git',
      [
        '-C',
        repository,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { env: environment, extendEnv: false },
    ).stdout;
  git('init', '--quiet', '--template=');
  await writeFile(join(repository, 'run.ts'), 'one\ntwo\nreturn request;\n');
  for (const [path, text] of Object.entries(options.baseFiles ?? {})) await writeFile(join(repository, path), text);
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  await writeFile(join(repository, 'run.ts'), 'one\ntwo\nreturn retry(request);\n');
  git('add', '.');
  git('commit', '--quiet', '-m', 'head');
  const head = git('rev-parse', 'HEAD');
  const calls: string[] = [],
    authorizations: (string | undefined)[] = [],
    toolAuthorizations: (string | undefined)[] = [];
  const mcp = await fixtureHttp(
    { onCall: (name) => calls.push(name), ...(options.mcpMode === undefined ? {} : { mode: options.mcpMode }) },
    'json',
    (authorization) => toolAuthorizations.push(authorization),
  );
  const modelRequests: Record<string, unknown>[] = [];
  const toolsUsed = new Set<string>();
  let notified = false;
  const server = createServer(async (request, response) => {
    authorizations.push(request.headers.authorization);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    modelRequests.push(body);
    const review = JSON.stringify(body.messages ?? body.input).includes('redline-file-review/v14');
    if (review) options.onReviewRequest?.(body);
    if (review && !notified) {
      notified = true;
      await options.onReview?.(root, repository);
    }
    const delay = options.delayReviewForRequest?.(body) ?? options.delayReviewMs;
    if (review && delay !== undefined && delay > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        response.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (response.destroyed) return;
    }
    if (review && options.reviewFailure !== undefined) {
      response.writeHead(options.reviewFailure.status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: options.reviewFailure.message, type: 'fixture' } }));
      return;
    }
    const userText = (body.messages ?? body.input ?? [])
      .filter((entry: { role?: string }) => entry.role === 'user')
      .map((entry: { content: unknown }) =>
        typeof entry.content === 'string'
          ? entry.content
          : Array.isArray(entry.content)
            ? entry.content.map((part: { text?: string }) => part.text ?? '').join('\n')
            : '',
      )
      .join('\n');
    const fileId = /"fileId":"(\d{6})"/u.exec(userText)?.[1] ?? '000001';
    const candidateAnswer =
      !review || options.candidateForRequest === undefined
        ? candidate === cleanCandidate
          ? { ...cleanCandidate, fileId }
          : candidate
        : options.candidateForRequest(body, fileId);
    const answer =
      !options.omitImpact && candidateAnswer !== null && typeof candidateAnswer === 'object'
        ? {
            impactAnalysis: {
              status: 'not-applicable',
              changedSymbols: [],
              callers: [],
              summary: 'Synthetic fixture does not attest semantic analysis.',
              limitation: '',
            },
            ...candidateAnswer,
          }
        : candidateAnswer;
    const selectedTool =
      options.reviewToolNameForRequest === undefined ? options.reviewToolName : options.reviewToolNameForRequest(body);
    const tool =
      review && (!toolsUsed.has(fileId) || options.repeatReviewTools === true) && selectedTool !== null
        ? body.tools?.find((tool: { name?: string; function?: { name: string } }) =>
            selectedTool === undefined
              ? (tool.function?.name ?? tool.name ?? '').startsWith('mcp_')
              : (tool.function?.name ?? tool.name) === selectedTool,
          )
        : undefined;
    if (tool) toolsUsed.add(fileId);
    const toolName = tool?.function?.name ?? tool?.name;
    const answerText = JSON.stringify(review ? answer : claims);
    const content =
      options.fenceWithoutJsonObject && body.response_format?.type !== 'json_object'
        ? '```json\n' + answerText + '\n```'
        : answerText;
    const toolCalls = tool
      ? Array.from({ length: options.reviewToolBatchSize?.(body, fileId) ?? 1 }, (_, index) => ({
          id: options.repeatReviewTools
            ? `review-tool-${modelRequests.length}-${index}`
            : index === 0
              ? 'review-tool'
              : `review-tool-${index}`,
          ...(options.reviewToolIndex === undefined ? {} : { index: options.reviewToolIndex }),
          type: 'function',
          function: {
            name: toolName,
            arguments: JSON.stringify(
              options.reviewToolArguments ?? { value: options.reviewToolValue ?? 'review probe' },
            ),
          },
        }))
      : [];
    const message = tool
      ? {
          role: 'assistant',
          content: null,
          tool_calls: toolCalls,
        }
      : { role: 'assistant', content };
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify(
        request.url?.endsWith('/responses')
          ? {
              ...responsesReply(JSON.stringify(review ? answer : claims)),
              ...(tool
                ? {
                    output: toolCalls.map((call) => ({
                      type: 'function_call',
                      id: call.id,
                      call_id: call.id,
                      status: 'completed',
                      name: call.function.name,
                      arguments: call.function.arguments,
                    })),
                  }
                : {}),
              ...(review ? options.reviewResponseForRequest?.(body) : {}),
            }
          : {
              id: 'fixture',
              object: 'chat.completion',
              model: 'fixture-model',
              choices: [
                {
                  index: 0,
                  message: { ...message, ...options.chatFields },
                  finish_reason: tool ? 'tool_calls' : 'stop',
                },
              ],
              usage: { prompt_tokens: 5, completion_tokens: 10, total_tokens: 15 },
              ...(review ? options.reviewResponse : {}),
              ...(review ? options.reviewResponseForRequest?.(body) : {}),
            },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('fixture address');
  const configuration = {
    ...localConfiguration(`http://127.0.0.1:${address.port}/v1`),
    mcp: [
      {
        id: 'analysis',
        required: true,
        tools: [{ name: 'echo', readOnly: true }],
        transport: { kind: 'http', url: mcp.url, headers: {}, credentials: { authorization: 'TOOL_KEY' } },
      },
    ],
  };
  return {
    root,
    repository,
    base,
    head,
    git,
    configuration,
    environment,
    calls,
    authorizations,
    toolAuthorizations,
    modelRequests,
    outputDirectory: join(root, 'review'),
    close: async () => {
      server.closeAllConnections();
      mcp.server.closeAllConnections();
      await Promise.all([
        new Promise<void>((resolve) => server.close(() => resolve())),
        new Promise<void>((resolve) => mcp.server.close(() => resolve())),
      ]);
      await rm(root, { recursive: true, force: true });
    },
  };
}

export async function runReviewFixture(
  fixture: Awaited<ReturnType<typeof reviewFixture>>,
  mcp?: McpClient,
  progress?: ReviewProgressObserver,
) {
  const path = join(fixture.root, 'configuration.json');
  await writeFile(path, JSON.stringify(fixture.configuration));
  const configuration = await Effect.runPromise(
    loadConfiguration({ path, repository: fixture.repository, environment: fixture.environment }),
  );
  const request = {
    repository: fixture.repository,
    base: fixture.base,
    target: { kind: 'revision' as const, head: fixture.head, comparison: 'direct' as const },
    outputDirectory: fixture.outputDirectory,
  };
  const layer =
    mcp === undefined
      ? createLocalReviewLayer(configuration, request, fixture.environment, progress)
      : createReviewLayer(configuration, {
          capture: new GitRevisionSource(request, fixture.environment).captureEffect(),
          drivers: [new OpenAiDriver()],
          modelBinding: new ModelBindingResolver(configuration.selectedCredentials),
          conversation: new ModelConversation(),
          mcp,
          tools: new ToolDispatcher(),
          warmup: new WarmupService(),
          budget: Effect.runSync(RunBudget.make(configuration.run)),
          codeContext: new CodeContextProvider(),
          engine: new ReviewEngine(),
          writer: new ReviewWriter(),
          reuse: new ReviewReuseStore(),
          events: new OperationalEvents(),
        });
  return Effect.runPromise(
    Effect.gen(function* () {
      const application = yield* ReviewApplication;
      return yield* application.review(request);
    }).pipe(Effect.provide(layer)),
  );
}
