import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Effect } from 'effect';
import { forEachDirectoryEntry, safeCapturedPathEffect } from '../revision-source/files.ts';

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
const inventory = Effect.fnUntraced(function* (root: string) {
  const paths = ['capture.json', 'reviews/review.json'];
  let count = paths.length;
  let metadataBytes = 256;
  const visit = (path: string, depth: number): Effect.Effect<void, Error> =>
    Effect.gen(function* () {
      if (depth > 32) return yield* Effect.fail(new Error('Provenance depth limit'));
      const directory = yield* safeCapturedPathEffect(root, path);
      const info = yield* Effect.tryPromise(() => lstat(directory));
      if (
        !info.isDirectory() ||
        info.isSymbolicLink() ||
        (yield* Effect.tryPromise(() => realpath(directory))) !== directory
      )
        return yield* Effect.fail(new Error('Unsafe provenance directory'));
      yield* forEachDirectoryEntry(
        directory,
        Effect.fnUntraced(function* (entry) {
          if (++count > MAX_ENTRIES) return yield* Effect.fail(new Error('Provenance entry limit'));
          const child = path + '/' + entry.name;
          if (Buffer.byteLength(child) > 4096) return yield* Effect.fail(new Error('Provenance path limit'));
          if (entry.isDirectory()) yield* visit(child, depth + 1);
          else if (entry.isFile()) {
            // JSON escaping can expand each path character to six bytes.
            metadataBytes += Buffer.byteLength(child) * 6 + 160;
            if (metadataBytes > MAX_MANIFEST_BYTES) return yield* Effect.fail(new Error('Provenance metadata limit'));
            paths.push(child);
          } else return yield* Effect.fail(new Error('Unsafe provenance entry'));
        }),
      );
    });
  yield* visit('bundle', 0);
  yield* visit('source', 0);
  return paths.sort();
});

/** Streaming hashes include binary files. The trusted caller must retain the returned digest separately. */
export const createProvenance = Effect.fnUntraced(function* (outputDirectory: string) {
  const root = resolve(outputDirectory);
  if (
    (yield* Effect.tryPromise(() => realpath(root))) !== root ||
    !(yield* Effect.tryPromise(() => lstat(root))).isDirectory()
  )
    return yield* Effect.fail(new Error('Unsafe provenance root'));
  const paths = yield* inventory(root);
  const entries: ProvenanceEntry[] = [];
  let total = 0;
  for (const path of paths) {
    const destination = yield* safeCapturedPathEffect(root, path);
    if (!(yield* Effect.tryPromise(() => lstat(destination))).isFile())
      return yield* Effect.fail(new Error('Unsafe provenance file'));
    yield* Effect.acquireUseRelease(
      Effect.tryPromise(() => open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)),
      (handle) =>
        Effect.gen(function* () {
          const before = yield* Effect.tryPromise(() => handle.stat({ bigint: true }));
          if (!before.isFile() || before.size > BigInt(MAX_FILE_BYTES))
            return yield* Effect.fail(new Error('Provenance file limit'));
          const hash = createHash('sha256');
          const chunk = Buffer.alloc(CHUNK_BYTES);
          let bytes = 0;
          for (;;) {
            const { bytesRead } = yield* Effect.tryPromise(() =>
              handle.read(chunk, 0, Math.min(chunk.length, MAX_FILE_BYTES + 1 - bytes), null),
            );
            if (bytesRead === 0) break;
            bytes += bytesRead;
            total += bytesRead;
            if (bytes > MAX_FILE_BYTES || total > MAX_BYTES)
              return yield* Effect.fail(new Error('Provenance byte limit'));
            hash.update(chunk.subarray(0, bytesRead));
          }
          const after = yield* Effect.tryPromise(() => handle.stat({ bigint: true }));
          yield* safeCapturedPathEffect(root, path);
          const named = yield* Effect.tryPromise(() => lstat(destination, { bigint: true }));
          if (
            !named.isFile() ||
            named.dev !== before.dev ||
            named.ino !== before.ino ||
            before.size !== BigInt(bytes) ||
            before.size !== after.size ||
            before.mtimeNs !== after.mtimeNs ||
            before.ctimeNs !== after.ctimeNs
          )
            return yield* Effect.fail(new Error('Provenance input changed'));
          entries.push({ path, bytes, sha256: hash.digest('hex') });
        }),
      (handle) => Effect.tryPromise(() => handle.close()),
    );
  }
  if (JSON.stringify(paths) !== JSON.stringify(yield* inventory(root)))
    return yield* Effect.fail(new Error('Provenance inventory changed'));
  const manifest: ProvenanceManifest = { version: 1, entries };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES || total + Buffer.byteLength(text) > MAX_BYTES)
    return yield* Effect.fail(new Error('Provenance byte limit'));
  return { text, sha256: createHash('sha256').update(text).digest('hex') };
});
