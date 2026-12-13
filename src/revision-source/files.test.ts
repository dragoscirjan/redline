import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { readCapturedTextEffect } from './files.ts';

it('rechecks the captured file on each run and releases the handle when the byte budget fails', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'redline-captured-read-')));
  const path = join(root, 'file');
  const exhausted = new Error('budget exhausted');
  let remaining = 0;
  try {
    const read = readCapturedTextEffect(root, 'file', 8, undefined, (bytes) => {
      remaining -= bytes;
      if (remaining < 0) throw exhausted;
    });
    await writeFile(path, 'first');
    await expect(Effect.runPromise(read)).rejects.toBe(exhausted);
    expect(remaining).toBe(-5);
    await rm(path);
    await writeFile(path, 'second');
    remaining = 6;
    expect(await Effect.runPromise(read)).toBe('second');
    expect(remaining).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
