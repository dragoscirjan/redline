import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';

export interface WireRequest { readonly path: string; readonly body: Record<string, unknown>; readonly headers: IncomingHttpHeaders }
export function chatReply(content = 'Synthetic answer.') {
  return { id: 'chat-fixture', object: 'chat.completion', model: 'fixture-model', choices: [{ index: 0,
    message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } };
}
export function responsesReply(content = 'Synthetic answer.') {
  return { id: 'response-fixture', object: 'response', model: 'fixture-model', status: 'completed',
    output: [{ type: 'message', id: 'message-fixture', status: 'completed', role: 'assistant',
      content: [{ type: 'output_text', text: content, annotations: [] }] }],
    usage: { input_tokens: 13, output_tokens: 9, total_tokens: 22 } };
}
export async function wireFixture(api: 'chat' | 'responses', handle?: (request: WireRequest, response: ServerResponse) => void) {
  const requests: WireRequest[] = [];
  const expected = `/${api}/v1/${api === 'chat' ? 'chat/completions' : 'responses'}`;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => { body += chunk.toString(); if (body.length > 4_194_304) request.destroy(); });
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== expected) { response.writeHead(404); response.end(); return; }
      const input: WireRequest = { path: request.url, body: JSON.parse(body), headers: request.headers };
      requests.push(input);
      response.setHeader('content-type', 'application/json');
      if (handle !== undefined) handle(input, response);
      else response.end(JSON.stringify(api === 'chat' ? chatReply() : responsesReply()));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Fixture did not bind');
  return { requests, baseURL: `http://127.0.0.1:${address.port}/${api}/v1`,
    close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } };
}
