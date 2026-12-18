import { constants, type Dirent } from 'node:fs';
import { lstat, open, opendir, realpath, type FileHandle } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Effect } from 'effect';
import { McpFailure } from '../mcp/contracts.ts';

/** Materialized head source only; base/diff evidence and transport have independent bounds. */
export const MAX_CAPTURED_SOURCE_BYTES = 512 * 1024;

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Captured source operation failed', { cause: error });
}

export function fileOperation<A>(operation: () => Promise<A>): Effect.Effect<A, Error> {
  return Effect.tryPromise({ try: operation, catch: asError });
}

/** Stream entries so callers can enforce their own limits before reading the next one. */
export function forEachDirectoryEntry(
  path: string,
  visit: (entry: Dirent) => Effect.Effect<void, Error>,
): Effect.Effect<void, Error> {
  return Effect.acquireUseRelease(
    openCapturedHandle(() => opendir(path)),
    (directory) =>
      Effect.gen(function* () {
        const next = fileOperation(() => directory.read());
        for (let entry = yield* next; entry !== null; entry = yield* next) yield* visit(entry);
      }),
    (directory) => fileOperation(() => directory.close()),
  );
}

export function safeCapturedPathEffect(root: string, sourcePath: string): Effect.Effect<string, Error> {
  return Effect.gen(function* () {
    if (
      sourcePath === '' ||
      isAbsolute(sourcePath) ||
      sourcePath.includes('\\') ||
      sourcePath.includes('\0') ||
      sourcePath.split('/').some((part) => part === '' || part === '.' || part === '..')
    )
      return yield* Effect.fail(new McpFailure('invalid-path'));

    const absoluteRoot = resolve(root);
    if ((yield* fileOperation(() => realpath(absoluteRoot))) !== absoluteRoot)
      return yield* Effect.fail(new McpFailure('symlink-denied'));

    const destination = resolve(absoluteRoot, sourcePath);
    const inside = relative(absoluteRoot, destination);
    if (inside === '' || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside))
      return yield* Effect.fail(new McpFailure('invalid-path'));

    // Reject directory symlinks even when their targets remain inside the capture.
    const parent = dirname(destination);
    let current = absoluteRoot;
    for (const part of relative(absoluteRoot, parent).split(sep).filter(Boolean)) {
      current = join(current, part);
      const info = yield* fileOperation(() => lstat(current));
      if (!info.isDirectory() || info.isSymbolicLink()) return yield* Effect.fail(new McpFailure('symlink-denied'));
    }
    if ((yield* fileOperation(() => realpath(parent))) !== parent)
      return yield* Effect.fail(new McpFailure('symlink-denied'));
    return destination;
  });
}

function readChunk(
  handle: FileHandle,
  remaining: number,
  charge?: (bytes: number) => void,
): Effect.Effect<Buffer, Error> {
  // FileHandle.read cannot be cancelled. Account for completed reads before interruption.
  return Effect.uninterruptible(
    fileOperation(async () => {
      const chunk = Buffer.alloc(Math.min(65_536, remaining + 1));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead !== 0) charge?.(bytesRead);
      return chunk.subarray(0, bytesRead);
    }),
  );
}

// Node cannot cancel open() or opendir(). If the caller leaves first, the
// pending operation still owns the handle and must close it when it arrives.
function openCapturedHandle<A extends { close(): Promise<void> }>(acquire: () => Promise<A>): Effect.Effect<A, Error> {
  return Effect.interruptible(
    Effect.callback<A, Error>((resume) => {
      const pending = acquire();
      void pending.then(
        (handle) => resume(Effect.succeed(handle)),
        (error: unknown) => resume(Effect.fail(asError(error))),
      );
      return fileOperation(() => pending.then((handle) => handle.close())).pipe(Effect.forkDetach, Effect.asVoid);
    }),
  );
}

export function readCapturedTextEffect(
  root: string,
  sourcePath: string,
  limit: number,
  signal?: AbortSignal,
  charge?: (bytes: number) => void,
): Effect.Effect<string, Error> {
  return Effect.gen(function* () {
    const checkpoint = Effect.try({
      try: () => {
        signal?.throwIfAborted();
        charge?.(0);
      },
      catch: asError,
    });
    yield* checkpoint;

    const checkPath = safeCapturedPathEffect(root, sourcePath);
    const destination = yield* checkPath;
    const inspectName = fileOperation(() => lstat(destination));
    if ((yield* inspectName).isSymbolicLink()) return yield* Effect.fail(new McpFailure('symlink-denied'));

    return yield* Effect.acquireUseRelease(
      openCapturedHandle(() => open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)),
      (handle) =>
        Effect.gen(function* () {
          const before = yield* fileOperation(() => handle.stat());
          if (!before.isFile() || before.size > limit) return yield* Effect.fail(new McpFailure('source-byte-limit'));

          const chunks: Buffer[] = [];
          let bytes = 0;
          for (;;) {
            yield* checkpoint;
            const chunk = yield* readChunk(handle, limit - bytes, charge);
            if (chunk.length === 0) break;
            bytes += chunk.length;
            if (bytes > limit) return yield* Effect.fail(new McpFailure('source-byte-limit'));
            chunks.push(chunk);
          }

          const after = yield* fileOperation(() => handle.stat());
          yield* checkPath;
          const named = yield* inspectName;
          if (
            !named.isFile() ||
            named.isSymbolicLink() ||
            named.dev !== before.dev ||
            named.ino !== before.ino ||
            before.size !== after.size ||
            before.mtimeMs !== after.mtimeMs ||
            before.ctimeMs !== after.ctimeMs
          )
            return yield* Effect.fail(new McpFailure('capture-changed'));

          const result = yield* Effect.try({
            try: () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)),
            catch: () => new McpFailure('binary-source'),
          });
          if (result.includes('\0')) return yield* Effect.fail(new McpFailure('binary-source'));
          return result;
        }),
      (handle) => fileOperation(() => handle.close()),
    );
  });
}
