import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Effect } from 'effect';
import { McpClient } from '../mcp/client.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import { ModelConversation } from '../model-runtime/conversation.ts';
import { chatReply, wireFixture } from '../model-runtime/drivers/openai/wire.fixture.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import { fixtureBinding } from '../model-runtime/model.fixture.ts';
import { RunBudget, ToolAllowance } from './budget.ts';
import { WarmupService } from './warmup.ts';

export const components = ['cgc', 'gitnexus', 'sequential-thinking', 'context-mode'] as const;
export const claims = {
  summary: 'Synthetic warmup claims readiness.',
  components: Object.fromEntries(components.map((id) => [id, { available: true, detail: 'Claimed available.' }])),
};
export interface WarmupFixtureOptions {
  calls?: readonly string[];
  candidate?: unknown;
  required?: boolean;
  provider?: string;
  componentNames?: readonly string[];
  componentsConfigured?: boolean;
  disabled?: boolean;
  action?: 'index' | 'reuse';
  result?: Record<string, unknown>;
  results?: Readonly<Record<string, Record<string, unknown>>>;
  toolError?: boolean;
  secret?: string;
  toolSecret?: string;
  redactionValues?: readonly string[];
  hangDiscovery?: boolean;
  budgetTimeoutMs?: number;
  maxToolCalls?: number;
  warmupMaxToolCalls?: number;
  missingTools?: boolean;
  mcpRequired?: boolean;
  missingSession?: boolean;
}
export async function warmupFixture(options: WarmupFixtureOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), 'redline-warmup-'));
  const sourceDirectory = join(root, 'source');
  const reviewDirectory = join(root, 'review');
  await Promise.all([mkdir(sourceDirectory), mkdir(reviewDirectory)]);
  await writeFile(join(sourceDirectory, 'example.ts'), 'export const answer = 42;\n');
  const identity = { repository: 'synthetic-repository', base: 'a'.repeat(40), head: 'b'.repeat(40) };
  const toolNames = ['probe', 'index', 'reuse', 'query'];
  let signalDiscovery: () => void = () => undefined;
  const discoveryStarted = new Promise<void>((resolve) => {
    signalDiscovery = resolve;
  });
  const server = createServer(async (request, response) => {
    const sdk = new Server({ name: 'synthetic-warmup', version: '1' }, { capabilities: { tools: {} } });
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    sdk.setRequestHandler(ListToolsRequestSchema, async () => {
      signalDiscovery();
      if (options.hangDiscovery) await new Promise(() => undefined);
      return {
        tools: (options.missingTools ? [] : toolNames).map((name) => ({
          name,
          inputSchema: { type: 'object' as const, properties: {}, additionalProperties: false },
        })),
      };
    });
    sdk.setRequestHandler(CallToolRequestSchema, async (call) => ({
      ...(options.toolError ? { isError: true } : {}),
      content: [],
      structuredContent: {
        repository: identity.repository,
        head: identity.head,
        sourceDirectory,
        action: call.params.name,
        persistence: 'shared',
        databasePath: null,
        matches: ['example.ts'],
        ...options.result,
        ...options.results?.[call.params.name],
      },
    }));
    response.once('close', () => void sdk.close());
    try {
      await sdk.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Missing fixture address');
  let turn = 0;
  const model = await wireFixture('chat', (_request, response) => {
    const name = options.calls?.[turn++];
    response.end(
      JSON.stringify(
        name === undefined
          ? chatReply(
              JSON.stringify(
                options.candidate === undefined
                  ? {
                      ...claims,
                      components: {
                        ...claims.components,
                        ...Object.fromEntries(
                          (options.componentNames ?? []).map((id) => [id, { available: true, detail: 'Claimed.' }]),
                        ),
                      },
                    }
                  : options.candidate,
              ),
            )
          : {
              ...chatReply(),
              choices: [
                {
                  index: 0,
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ id: `call-${turn}`, type: 'function', function: { name, arguments: '{}' } }],
                  },
                },
              ],
            },
      ),
    );
  });
  const operation = (name: string) => ({
    call: { kind: 'mcp' as const, connectionId: 'fixture', name, arguments: {} },
    resultSchema: { type: 'object' as const },
  });
  const request = {
    binding: {
      ...fixtureBinding(model.baseURL),
      credential:
        options.secret === undefined ? { kind: 'none' as const } : { kind: 'api-key' as const, value: options.secret },
    },
    controls: {
      maxOutputTokens: 500,
      limits: {
        timeoutMs: 200_000,
        maxRequestBytes: 2_000_000,
        maxResponseBytes: 20_000_000,
        toolTimeoutMs: 200_000,
        maxToolResultBytes: 2_000_000,
      },
      reasoning: { effort: 'high' as const },
    },
    components: Object.fromEntries(
      (options.componentNames ?? components).map((id) => [
        id,
        options.componentsConfigured === false ? null : operation('probe'),
      ]),
    ),
    indexing: options.disabled
      ? { mode: 'disabled' as const }
      : {
          mode: 'selected' as const,
          provider: options.provider ?? 'gitnexus',
          required: options.required ?? false,
          probe: operation('probe'),
          indexOrReuse: operation(options.action ?? 'index'),
          query: operation('query'),
        },
  };
  const mcp = new McpClient({ profile: 'local' });
  const budget = Effect.runSync(
    RunBudget.make({
      timeoutMs: options.budgetTimeoutMs ?? 15000,
      maxModelCalls: 15,
      maxToolCalls: options.maxToolCalls ?? 15,
      maxOutputTokens: 7500,
      maxRequestBytes: 3000000,
      maxResponseBytes: 3000000,
      maxConversationBytes: 1000000,
    }),
  );
  const capture = { reviewDirectory, sourceDirectory, contextSnapshot: identity, dispose: async () => undefined };
  return {
    root,
    sourceDirectory,
    reviewDirectory,
    identity,
    request,
    budget,
    capture,
    discoveryStarted,
    run: () =>
      Effect.scoped(
        Effect.gen(function* () {
          const session = yield* mcp.connect({
            id: 'fixture',
            required: options.mcpRequired ?? false,
            tools: toolNames.map((name) => ({ name, readOnly: true })),
            transport: {
              kind: 'http',
              url: `http://127.0.0.1:${address.port}/mcp`,
              headers: {},
              credentials: options.toolSecret === undefined ? {} : { Authorization: `Bearer ${options.toolSecret}` },
            },
          });
          const toolAllowance =
            options.warmupMaxToolCalls === undefined
              ? undefined
              : yield* ToolAllowance.make('warmup', options.warmupMaxToolCalls);
          return yield* new WarmupService().run(request, {
            driver: new OpenAiDriver(),
            conversation: new ModelConversation(),
            tools: new ToolDispatcher(),
            budget,
            ...(toolAllowance === undefined ? {} : { toolAllowance }),
            secrets: options.redactionValues ?? (options.toolSecret === undefined ? [] : [options.toolSecret]),
            toolContext: {
              mcp,
              sessions: options.missingSession ? new Map() : new Map([['fixture', session]]),
              capture,
            },
          });
        }),
      ),
    close: async () => {
      await model.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    },
  };
}
