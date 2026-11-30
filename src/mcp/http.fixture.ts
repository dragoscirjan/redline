import { createServer, type Server as HttpServer } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { fixtureServer, type FixtureOptions } from './server.fixture.ts';

/** Real loopback transport with synthetic tools. The caller owns server closure. */
export async function fixtureHttp(
  options: FixtureOptions = {},
  responseMode: 'json' | 'sse' = 'json',
  onHeaders?: (authorization: string | undefined) => void,
): Promise<{ readonly server: HttpServer; readonly url: string }> {
  const server = createServer(async (request, response) => {
    onHeaders?.(request.headers.authorization);
    const sdk = fixtureServer(options);
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: responseMode === 'json' });
    response.once('close', () => {
      void sdk.close();
    });
    try {
      await sdk.connect(transport);
      await transport.handleRequest(request, response);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('missing loopback address');
  return { server, url: `http://127.0.0.1:${address.port}/mcp` };
}
