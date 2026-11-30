import { createServer, type Server } from 'node:http';

interface HandshakeRequest {
  readonly method: string;
  readonly rpcMethod: string;
  readonly authorization: string | undefined;
  readonly sessionId: string | string[] | undefined;
  readonly closed: boolean;
}

/** A stateful loopback endpoint for handshake and remote-session cleanup faults. */
export async function fixtureHandshake(
  options: {
    readonly stallInitialized?: boolean;
    readonly deleteStatus?: 204 | 405 | 500 | 'stall';
  } = {},
): Promise<{ readonly server: Server; readonly url: string; readonly requests: readonly HandshakeRequest[] }> {
  const requests: HandshakeRequest[] = [];
  const server = createServer((request, response) => {
    const observed = {
      method: request.method ?? '',
      rpcMethod: '',
      authorization: request.headers.authorization,
      sessionId: request.headers['mcp-session-id'],
      closed: false,
    };
    requests.push(observed);
    response.once('close', () => {
      observed.closed = true;
    });
    if (request.method === 'GET') {
      response.writeHead(405);
      response.end();
      return;
    }
    if (request.method === 'DELETE') {
      if (options.deleteStatus !== 'stall') {
        response.writeHead(options.deleteStatus ?? 204);
        response.end();
      }
      return;
    }
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      try {
        const message: { id?: unknown; method?: string } = JSON.parse(body);
        observed.rpcMethod = message.method ?? '';
        if (message.method === 'initialize') {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'synthetic-session' });
          response.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: message.id,
              result: {
                protocolVersion: '2025-03-26',
                capabilities: { tools: {} },
                serverInfo: { name: 'handshake-fixture', version: '1' },
              },
            }),
          );
        } else if (message.method === 'notifications/initialized') {
          if (!options.stallInitialized) {
            response.writeHead(202);
            response.end();
          }
        } else if (message.method === 'notifications/cancelled') {
          response.writeHead(202);
          response.end();
        } else {
          response.writeHead(400);
          response.end();
        }
      } catch {
        response.writeHead(400);
        response.end();
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('missing loopback address');
  return { server, url: `http://127.0.0.1:${address.port}/mcp`, requests };
}
