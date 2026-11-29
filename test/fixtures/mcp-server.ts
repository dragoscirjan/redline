import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';

export interface FixtureOptions {
  readonly mode?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly cancelled?: () => void;
  readonly spawnChild?: () => void;
}
export function fixtureServer(options: FixtureOptions = {}): Server {
  const server = new Server({ name: 'synthetic-mcp', version: '1.0.0' }, { capabilities: { tools: {} } });
  const inputSchema = {
    type: 'object' as const,
    properties: { value: { type: 'string' as const }, delay: { type: 'integer' as const, minimum: 0, maximum: 10_000 } },
    additionalProperties: false,
  };
  const tools = ['echo', 'slow', 'failure', 'rpc_error', 'invalid', 'environment', 'spawn', 'large'].map(name => ({
    name, inputSchema: structuredClone(inputSchema),
    ...(name === 'echo' || name === 'invalid' ? { outputSchema: {
      type: 'object' as const, properties: { value: { type: 'string' as const } }, required: ['value'], additionalProperties: false,
    } } : {}),
  }));
  server.setRequestHandler(ListToolsRequestSchema, async request => {
    const mode = options.mode;
    if (mode === 'collision') return { tools: [tools[0], tools[0]] };
    if (mode === 'bad-schema') return { tools: [{ name: 'echo', inputSchema: { type: 'object', $ref: 'https://invalid.test/schema' } }] };
    if (mode === 'invalid-schema') return { tools: [{ name: 'echo', inputSchema: { type: 'object', properties: { value: { type: 'string', minLength: -1 } } } }] };
    if (mode === 'huge-schema') return { tools: [{ name: 'echo', inputSchema: { type: 'object', description: 'x'.repeat(70_000) } }] };
    if (mode === 'cycle') return { tools: [], nextCursor: 'same' };
    if (mode === 'pages') return { tools: [], nextCursor: String(Number(request.params?.cursor ?? 0) + 1) };
    if (mode === 'hang-discovery') await new Promise(() => undefined);
    if (mode === 'redact-catalog') return { tools: [{ name: 'echo', description: options.environment?.TEST_SECRET ?? '', inputSchema }] };
    if (request.params?.cursor === undefined) return { tools: tools.slice(0, 4), nextCursor: 'second' };
    return { tools: tools.slice(4) };
  });
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const args = request.params.arguments ?? {};
    const value = typeof args.value === 'string' ? args.value : '';
    switch (request.params.name) {
      case 'slow':
        await new Promise<void>((resolve, reject) => {
          const cancelled = (): void => { clearTimeout(timer); options.cancelled?.(); reject(new Error('synthetic cancelled')); };
          const timer = setTimeout(() => { extra.signal.removeEventListener('abort', cancelled); resolve(); },
            typeof args.delay === 'number' ? args.delay : 5000);
          extra.signal.addEventListener('abort', cancelled, { once: true });
        });
        return { content: [{ type: 'text', text: 'done' }] };
      case 'failure': return { isError: true, content: [{ type: 'text', text: value }] };
      case 'rpc_error': throw new McpError(ErrorCode.InternalError, value);
      case 'invalid': return { content: [], structuredContent: { value: 123 } };
      case 'large': return { content: [{ type: 'text', text: 'x'.repeat(2_000_000) }] };
      case 'environment': return { content: [{ type: 'text', text: JSON.stringify(options.environment ?? {}) }] };
      case 'spawn': options.spawnChild?.(); return { content: [{ type: 'text', text: 'spawned' }] };
      default: return { content: [{ type: 'text', text: value }], structuredContent: { value } };
    }
  });
  return server;
}
