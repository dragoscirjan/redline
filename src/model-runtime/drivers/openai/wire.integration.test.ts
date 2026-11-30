import { once } from 'node:events';
import { request } from 'node:http';
import { expect, it } from 'vitest';
import { wireFixture } from './wire.fixture.ts';

async function send(url: string, parts: readonly Buffer[]) {
  const client = request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'transfer-encoding': 'chunked',
      expect: '100-continue',
    },
  });
  let timedOut = false;
  client.setTimeout(2000, () => {
    timedOut = true;
    client.destroy();
  });
  const done = new Promise<'response' | 'closed'>((resolve, reject) => {
    client.once('response', (response) => {
      response.resume();
      response.once('end', () => resolve('response'));
    });
    client.once('error', () => (timedOut ? reject(new Error('Fixture request timed out')) : resolve('closed')));
  });
  try {
    // The continue handshake installs the receiver before separate HTTP chunks are flushed.
    const ready = once(client, 'continue');
    client.flushHeaders();
    await ready;
    for (const part of parts.slice(0, -1)) {
      await new Promise<void>((resolve, reject) => client.write(part, (error) => (error ? reject(error) : resolve())));
    }
    client.end(parts.at(-1));
    return await done;
  } finally {
    client.destroy();
    await done.catch(() => undefined);
  }
}

it('captures UTF-8 byte-identically when a character crosses HTTP chunks', async () => {
  const server = await wireFixture('chat');
  try {
    const bytes = Buffer.from('{"value":"€"}');
    const split = bytes.indexOf(Buffer.from('€')) + 1;
    expect(await send(`${server.baseURL}/chat/completions`, [bytes.subarray(0, split), bytes.subarray(split)])).toBe(
      'response',
    );
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.body).toEqual({ value: '€' });
  } finally {
    await server.close();
  }
});

it('caps captured request bytes rather than decoded UTF-16 code units', async () => {
  const server = await wireFixture('chat');
  try {
    const bytes = Buffer.from(JSON.stringify({ value: '€'.repeat(1_500_000) }));
    expect(bytes.byteLength).toBeGreaterThan(4_194_304);
    expect(await send(`${server.baseURL}/chat/completions`, [bytes])).toBe('closed');
    expect(server.requests).toHaveLength(0);
  } finally {
    await server.close();
  }
});
