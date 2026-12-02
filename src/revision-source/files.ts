import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { McpFailure } from '../mcp/contracts.ts';

// Shared capture-only file access, adapted from the existing captured-source tool.
export async function safeCapturedPath(root: string, sourcePath: string): Promise<string> {
  if (
    sourcePath === '' ||
    isAbsolute(sourcePath) ||
    sourcePath.includes('\\') ||
    sourcePath.includes('\0') ||
    sourcePath.split('/').some((part) => part === '' || part === '.' || part === '..')
  )
    throw new McpFailure('invalid-path');
  const absoluteRoot = resolve(root);
  if ((await realpath(absoluteRoot)) !== absoluteRoot) throw new McpFailure('symlink-denied');
  const destination = resolve(absoluteRoot, sourcePath);
  const inside = relative(absoluteRoot, destination);
  if (inside === '' || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside))
    throw new McpFailure('invalid-path');
  // Checking every parent denies directory symlinks, including aliases that still point inside the capture.
  let current = absoluteRoot;
  for (const part of relative(absoluteRoot, dirname(destination)).split(sep).filter(Boolean)) {
    current = join(current, part);
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new McpFailure('symlink-denied');
  }
  if ((await realpath(dirname(destination))) !== dirname(destination)) throw new McpFailure('symlink-denied');
  return destination;
}
export async function readCapturedText(
  root: string,
  sourcePath: string,
  limit: number,
  signal: AbortSignal,
  charge: (bytes: number) => void = () => {},
): Promise<string> {
  signal.throwIfAborted();
  charge(0);
  const destination = await safeCapturedPath(root, sourcePath);
  if ((await lstat(destination)).isSymbolicLink()) throw new McpFailure('symlink-denied');
  const handle = await open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > limit) throw new McpFailure('source-byte-limit');
    const chunks: Buffer[] = [];
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      charge(0);
      const chunk = Buffer.alloc(Math.min(65_536, limit + 1 - bytes));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      bytes += bytesRead;
      charge(bytesRead);
      if (bytes > limit) throw new McpFailure('source-byte-limit');
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    await safeCapturedPath(root, sourcePath);
    const named = await lstat(destination);
    if (!named.isFile() || named.isSymbolicLink() || named.dev !== before.dev || named.ino !== before.ino)
      throw new McpFailure('capture-changed');
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
      throw new McpFailure('capture-changed');
    let result: string;
    try {
      result = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
    } catch {
      throw new McpFailure('binary-source');
    }
    if (result.includes('\0')) throw new McpFailure('binary-source');
    return result;
  } finally {
    await handle.close();
  }
}
