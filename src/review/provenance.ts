import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { safeCapturedPath } from '../revision-source/files.ts';

const MAX_ENTRIES = 50_000;
const MAX_BYTES = 512 * 1024 * 1024;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

export interface ProvenanceEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}
export interface ProvenanceManifest {
  readonly version: 1;
  readonly entries: readonly ProvenanceEntry[];
}

/** Inventory only authoritative capture files, never projections or contributor-selected roots. */
async function inventory(root: string, signal: AbortSignal): Promise<string[]> {
  const paths = ['capture.json', 'reviews/review.json'];
  let count = paths.length;
  let metadataBytes = 256;
  const visit = async (path: string, depth: number): Promise<void> => {
    signal.throwIfAborted();
    if (depth > 32) throw new Error('Provenance depth limit');
    const directory = await safeCapturedPath(root, path);
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(directory)) !== directory)
      throw new Error('Unsafe provenance directory');
    const entries = await opendir(directory);
    for await (const entry of entries) {
      signal.throwIfAborted();
      if (++count > MAX_ENTRIES) throw new Error('Provenance entry limit');
      const child = path + '/' + entry.name;
      if (Buffer.byteLength(child) > 4096) throw new Error('Provenance path limit');
      if (entry.isDirectory()) await visit(child, depth + 1);
      else if (entry.isFile()) {
        // JSON escaping can expand each path character to six bytes.
        metadataBytes += Buffer.byteLength(child) * 6 + 160;
        if (metadataBytes > MAX_MANIFEST_BYTES) throw new Error('Provenance metadata limit');
        paths.push(child);
      } else throw new Error('Unsafe provenance entry');
    }
  };
  await visit('bundle', 0);
  await visit('source', 0);
  return paths.sort();
}

/** Streaming hashes include binary files. The trusted caller must retain the returned digest separately. */
export async function createProvenance(
  outputDirectory: string,
  signal: AbortSignal,
): Promise<{ readonly text: string; readonly sha256: string }> {
  signal.throwIfAborted();
  const root = resolve(outputDirectory);
  if ((await realpath(root)) !== root || !(await lstat(root)).isDirectory()) throw new Error('Unsafe provenance root');
  const paths = await inventory(root, signal);
  const entries: ProvenanceEntry[] = [];
  let total = 0;
  for (const path of paths) {
    signal.throwIfAborted();
    const destination = await safeCapturedPath(root, path);
    if (!(await lstat(destination)).isFile()) throw new Error('Unsafe provenance file');
    const handle = await open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || before.size > BigInt(MAX_FILE_BYTES)) throw new Error('Provenance file limit');
      const hash = createHash('sha256');
      const chunk = Buffer.alloc(CHUNK_BYTES);
      let bytes = 0;
      for (;;) {
        signal.throwIfAborted();
        const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, MAX_FILE_BYTES + 1 - bytes), null);
        if (bytesRead === 0) break;
        bytes += bytesRead;
        total += bytesRead;
        if (bytes > MAX_FILE_BYTES || total > MAX_BYTES) throw new Error('Provenance byte limit');
        hash.update(chunk.subarray(0, bytesRead));
      }
      signal.throwIfAborted();
      const after = await handle.stat({ bigint: true });
      await safeCapturedPath(root, path);
      const named = await lstat(destination, { bigint: true });
      if (
        !named.isFile() ||
        named.dev !== before.dev ||
        named.ino !== before.ino ||
        before.size !== BigInt(bytes) ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        throw new Error('Provenance input changed');
      entries.push({ path, bytes, sha256: hash.digest('hex') });
    } finally {
      await handle.close();
    }
  }
  if (JSON.stringify(paths) !== JSON.stringify(await inventory(root, signal)))
    throw new Error('Provenance inventory changed');
  const manifest: ProvenanceManifest = { version: 1, entries };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES || total + Buffer.byteLength(text) > MAX_BYTES)
    throw new Error('Provenance byte limit');
  signal.throwIfAborted();
  return { text, sha256: createHash('sha256').update(text).digest('hex') };
}
