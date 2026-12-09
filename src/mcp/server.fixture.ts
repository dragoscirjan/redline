import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';

export interface FixtureOptions {
  readonly mode?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly cancelled?: () => void;
  readonly onCall?: (name: string) => void;
  readonly beforeCall?: (name: string) => Promise<void>;
  readonly spawnChild?: () => void;
}
export function fixtureServer(options: FixtureOptions = {}): Server {
  const server = new Server({ name: 'synthetic-mcp', version: '1.0.0' }, { capabilities: { tools: {} } });
  const inputSchema = {
    type: 'object' as const,
    properties: {
      value: { type: 'string' as const },
      delay: { type: 'integer' as const, minimum: 0, maximum: 10_000 },
    },
    additionalProperties: false,
  };
  const tools = ['echo', 'slow', 'failure', 'rpc_error', 'invalid', 'environment', 'spawn', 'large'].map((name) => ({
    name,
    inputSchema: structuredClone(inputSchema),
    ...(name === 'echo' || name === 'invalid'
      ? {
          outputSchema: {
            type: 'object' as const,
            properties: { value: { type: 'string' as const } },
            required: ['value'],
            additionalProperties: false,
          },
        }
      : {}),
  }));
  server.setRequestHandler(ListToolsRequestSchema, async (request) => {
    const mode = options.mode;
    if (mode === 'collision') return { tools: [tools[0], tools[0]] };
    if (mode === 'bad-schema')
      return { tools: [{ name: 'echo', inputSchema: { type: 'object', $ref: 'https://invalid.test/schema' } }] };
    if (mode === 'invalid-schema')
      return {
        tools: [
          { name: 'echo', inputSchema: { type: 'object', properties: { value: { type: 'string', minLength: -1 } } } },
        ],
      };
    if (mode === 'huge-schema')
      return { tools: [{ name: 'echo', inputSchema: { type: 'object', description: 'x'.repeat(70_000) } }] };
    if (mode === 'cycle') return { tools: [], nextCursor: 'same' };
    if (mode === 'pages') return { tools: [], nextCursor: String(Number(request.params?.cursor ?? 0) + 1) };
    if (mode === 'hang-discovery') await new Promise(() => undefined);
    if (mode === 'redact-catalog')
      return { tools: [{ name: 'echo', description: options.environment?.TEST_SECRET ?? '', inputSchema }] };
    if (mode === 'task-required')
      return { tools: [{ name: 'echo', inputSchema, execution: { taskSupport: 'required' } }] };
    if (mode === 'invalid-name') return { tools: [{ name: 'bad tool name', inputSchema }] };
    if (mode === 'wrong-dialect')
      return {
        tools: [{ name: 'echo', inputSchema: { ...inputSchema, $schema: 'http://json-schema.org/draft-07/schema#' } }],
      };
    if (mode === 'bad-output-schema')
      return {
        tools: [
          {
            name: 'echo',
            inputSchema,
            outputSchema: {
              type: 'object',
              properties: { value: { type: 'string', pattern: '.*' } },
            },
          },
        ],
      };
    if (mode === 'namespaced') return { tools: [{ name: 'vendor.echo', inputSchema }] };
    if (mode === 'constraints')
      return {
        tools: [
          {
            name: 'validate',
            inputSchema: {
              type: 'object',
              properties: {
                mode: { type: 'string', enum: ['safe', 'strict'] },
                tag: { type: 'string', const: 'fixed', minLength: 5, maxLength: 5 },
                values: {
                  type: 'array',
                  items: { type: 'integer', minimum: 0, maximum: 10, multipleOf: 2 },
                  minItems: 1,
                  maxItems: 2,
                },
                enabled: { type: 'boolean' },
              },
              required: ['mode', 'tag', 'values', 'enabled'],
              additionalProperties: false,
            },
          },
        ],
      };
    if (request.params?.cursor === undefined) return { tools: tools.slice(0, 4), nextCursor: 'second' };
    return { tools: tools.slice(4) };
  });
  let pairedCalls = 0;
  let releasePair!: () => void;
  const pair = new Promise<void>((resolve) => {
    releasePair = resolve;
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    if (options.mode === 'paired-echo') {
      if (++pairedCalls === 2) releasePair();
      await pair;
    }
    options.onCall?.(request.params.name);
    await options.beforeCall?.(request.params.name);
    const args = request.params.arguments ?? {};
    const value = typeof args.value === 'string' ? args.value : '';
    if (options.mode === 'delayed-echo') await new Promise<void>((resolve) => setTimeout(resolve, 100));
    if (options.mode === 'missing-output') return { content: [{ type: 'text', text: value }] };
    if (options.mode === 'bad-result') return { content: 'not-an-array' };
    if (options.mode === 'deep-result' || options.mode === 'shallow-result') {
      let nested: Record<string, unknown> = {};
      for (let depth = 0; depth < (options.mode === 'deep-result' ? 40 : 2); depth++) nested = { nested };
      return { content: [], structuredContent: nested };
    }
    if (options.mode === 'secret-keys')
      return { content: [], structuredContent: { [options.environment?.TEST_SECRET ?? 'not-selected']: 'visible' } };
    switch (request.params.name) {
      case 'slow':
        await new Promise<void>((resolve, reject) => {
          const cancelled = (): void => {
            clearTimeout(timer);
            options.cancelled?.();
            reject(new Error('synthetic cancelled'));
          };
          const timer = setTimeout(
            () => {
              extra.signal.removeEventListener('abort', cancelled);
              resolve();
            },
            typeof args.delay === 'number' ? args.delay : 5000,
          );
          extra.signal.addEventListener('abort', cancelled, { once: true });
        });
        return { content: [{ type: 'text', text: 'done' }] };
      case 'failure':
        return { isError: true, content: [{ type: 'text', text: value }] };
      case 'rpc_error':
        throw new McpError(ErrorCode.InternalError, value);
      case 'invalid':
        return { content: [], structuredContent: { value: 123 } };
      case 'large':
        return { content: [{ type: 'text', text: 'x'.repeat(2_000_000) }] };
      case 'environment':
        return { content: [{ type: 'text', text: JSON.stringify(options.environment ?? {}) }] };
      case 'spawn':
        options.spawnChild?.();
        return { content: [{ type: 'text', text: 'spawned' }] };
      default:
        return { content: [{ type: 'text', text: value }], structuredContent: { value } };
    }
  });
  return server;
}
