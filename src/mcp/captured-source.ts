import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { Effect } from 'effect';
import {
  MAX_CAPTURED_SOURCE_BYTES,
  fileOperation,
  forEachDirectoryEntry,
  readCapturedTextEffect,
  safeCapturedPathEffect,
} from '../revision-source/files.ts';
import type { CapturedRevision } from '../revision-source/types.ts';
import { McpFailure, keys, record, text, type ToolAllowance } from './contracts.ts';
import { jsonBytes } from './schema.ts';

export interface CapturedToolCall {
  readonly name: 'list_files' | 'read_file' | 'search' | 'read_diff';
  readonly arguments: unknown;
}
function path(value: unknown, empty = false): string {
  const result = text(value);
  if (
    (!empty && result === '') ||
    isAbsolute(result) ||
    result.includes('\\') ||
    result.split('/').some((part) => part === '..' || part === '.' || (!empty && part === ''))
  )
    throw new McpFailure('invalid-path');
  return result;
}
function integer(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max)
    throw new McpFailure('invalid-input');
  return value;
}
function checked<A>(validate: () => A): Effect.Effect<A, Error> {
  return Effect.try({
    try: validate,
    catch: (error) => (error instanceof Error ? error : new McpFailure('invalid-input')),
  });
}

const files = Effect.fnUntraced(function* (root: string, allowance: ToolAllowance, signal: AbortSignal) {
  if ((yield* fileOperation(() => realpath(root))) !== resolve(root))
    return yield* Effect.fail(new McpFailure('symlink-denied'));
  const paths: string[] = [];
  let entries = 0;
  let inert = 0;
  const visit = (prefix: string, depth: number): Effect.Effect<void, Error> =>
    Effect.gen(function* () {
      if (depth > 32) return yield* Effect.fail(new McpFailure('source-depth'));
      const full = prefix === '' ? root : yield* safeCapturedPathEffect(root, prefix);
      if (!(yield* fileOperation(() => lstat(full))).isDirectory())
        return yield* Effect.fail(new McpFailure('symlink-denied'));
      yield* forEachDirectoryEntry(
        full,
        Effect.fnUntraced(function* (entry) {
          yield* checked(() => {
            signal.throwIfAborted();
            allowance.check();
          });
          if (++entries > 20_000) return yield* Effect.fail(new McpFailure('source-file-limit'));
          const sourcePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
          if (entry.isDirectory()) yield* visit(sourcePath, depth + 1);
          else if (entry.isFile()) paths.push(sourcePath);
          else inert++;
        }),
      );
    });
  // The MCP deadline can expire while opendir is still waiting for its first handle.
  const aborted = Effect.callback<void, Error>((resume) => {
    const abort = () => resume(checked(() => signal.throwIfAborted()));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    return Effect.sync(() => signal.removeEventListener('abort', abort));
  });
  yield* Effect.raceFirst(aborted, visit('', 0));
  return { paths: paths.sort(), inert };
});

interface CitationLineInput {
  readonly line: number;
  readonly text: string;
  readonly path?: string;
}
function* numberedLines(lines: readonly string[], start: number, end: number): Iterable<CitationLineInput> {
  for (let index = start - 1; index < Math.min(end, lines.length); index++) {
    const text = lines[index];
    if (text !== undefined) yield { line: index + 1, text };
  }
}
/** Optional model formatting data never replaces text or expands the selected result bound. */
function withCitationLines(
  result: Record<string, unknown>,
  lines: Iterable<CitationLineInput>,
  limit: number,
): Record<string, unknown> {
  const available = Math.min(16 * 1024, limit - Buffer.byteLength(JSON.stringify(result)) + 1);
  const citationLines: { line: number; evidence: string; path?: string }[] = [];
  let bytes = Buffer.byteLength(JSON.stringify({ citationLines, citationLinesTruncated: false }));
  if (bytes > available) return result;
  let citationLinesTruncated = false;
  for (const { line, text, path } of lines) {
    const entry = {
      ...(path === undefined ? {} : { path }),
      line,
      evidence: text.endsWith('\n') ? text.slice(0, -1) : text,
    };
    bytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (bytes > available) {
      citationLinesTruncated = true;
      break;
    }
    citationLines.push(entry);
  }
  return { ...result, citationLines, citationLinesTruncated };
}

export const callCapturedTool = Effect.fnUntraced(function* (
  capture: CapturedRevision,
  call: CapturedToolCall,
  allowance: ToolAllowance,
  signal: AbortSignal,
) {
  const args = yield* checked(() => {
    keys(record(call), ['name', 'arguments']);
    jsonBytes(call.arguments, allowance.limits.argumentBytes);
    return record(call.arguments);
  });
  const check = (key: readonly (string | undefined)[], value: string) =>
    checked(() => {
      if (
        capture.sourceHashes !== undefined &&
        capture.sourceHashes.get(JSON.stringify(key)) !== createHash('sha256').update(value).digest('hex')
      )
        throw new McpFailure('capture-changed');
    });
  const read = (root: string, name: string, limit = allowance.limits.messageBytes) =>
    readCapturedTextEffect(root, name, limit, signal, () => allowance.check());
  let result: unknown;
  if (call.name === 'read_file') {
    const { sourcePath, start, end } = yield* checked(() => {
      keys(args, ['path', 'startLine', 'endLine']);
      return {
        sourcePath: path(args.path),
        start: integer(args.startLine, Number.MAX_SAFE_INTEGER),
        end: integer(args.endLine, Number.MAX_SAFE_INTEGER),
      };
    });
    if (end < start) return yield* Effect.fail(new McpFailure('invalid-line-range'));
    const source = yield* read(
      capture.sourceDirectory,
      sourcePath,
      Math.min(MAX_CAPTURED_SOURCE_BYTES, allowance.limits.messageBytes),
    ).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const head = capture.contextSnapshot?.head;
          const hashes = capture.sourceHashes;
          if (
            !('code' in error) ||
            error.code !== 'ENOENT' ||
            head === undefined ||
            hashes === undefined ||
            hashes.has(JSON.stringify([head, sourcePath])) ||
            !hashes.has(JSON.stringify(['inventory', head])) ||
            !hashes.has(JSON.stringify(['manifest']))
          )
            return yield* Effect.fail(error);
          // Missing optional paths are correctable only while admission evidence remains intact.
          const inventory = yield* files(capture.sourceDirectory, allowance, signal);
          if (inventory.inert !== 0) return yield* Effect.fail(new McpFailure('capture-changed'));
          yield* check(['inventory', head], JSON.stringify(inventory.paths));
          const raw = yield* read(capture.reviewDirectory, 'manifest.json', allowance.limits.transportBytes);
          yield* check(['manifest'], raw);
          const required = yield* checked(() => {
            const manifest = record(JSON.parse(raw));
            if (manifest.head !== head || !Array.isArray(manifest.files) || manifest.files.length > 20_000)
              throw new McpFailure('invalid-manifest');
            return manifest.files.map(record).some((file) => file.newPath === sourcePath && file.reviewed !== false);
          });
          return yield* Effect.fail(required ? error : new McpFailure('source-not-captured'));
        }),
      ),
    );
    yield* check([capture.contextSnapshot?.head, sourcePath], source);
    const lines = source.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
    if (start > lines.length && !(lines.length === 0 && start === 1))
      return yield* Effect.fail(new McpFailure('invalid-line-range'));
    result = withCitationLines(
      {
        path: sourcePath,
        startLine: start,
        endLine: Math.min(end, lines.length),
        text: lines.slice(start - 1, end).join(''),
        complete: true,
      },
      numberedLines(lines, start, end),
      allowance.limits.messageBytes,
    );
  } else if (call.name === 'read_diff') {
    const fileId = yield* checked(() => {
      keys(args, ['fileId']);
      return text(args.fileId);
    });
    if (!/^[0-9]{6}$/u.test(fileId)) return yield* Effect.fail(new McpFailure('invalid-file-id'));
    const raw = yield* read(capture.reviewDirectory, 'manifest.json', allowance.limits.transportBytes);
    yield* check(['manifest'], raw);
    yield* checked(() => {
      const manifest = record(JSON.parse(raw));
      jsonBytes(manifest, allowance.limits.transportBytes);
      if (manifest.version !== 2 || !Array.isArray(manifest.files) || manifest.files.length > 20_000)
        throw new McpFailure('invalid-manifest');
      const matches = manifest.files.map(record).filter((file) => file.id === fileId);
      if (matches.length !== 1 || matches[0]?.diffFile !== `diffs/${fileId}.diff`)
        throw new McpFailure('invalid-file-id');
    });
    const diff = yield* read(capture.reviewDirectory, `diffs/${fileId}.diff`);
    yield* check(['diff', fileId], diff);
    result = { fileId, text: diff, complete: true };
  } else if (call.name === 'list_files' || call.name === 'search') {
    const limit = yield* checked(() => {
      keys(args, call.name === 'list_files' ? ['prefix', 'limit'] : ['query', 'limit']);
      return integer(args.limit, Number.MAX_SAFE_INTEGER);
    });
    const scan = files(capture.sourceDirectory, allowance, signal);
    const inventory = yield* scan;
    const head = capture.contextSnapshot?.head;
    const checkInventory = (value: { paths: string[]; inert: number }) => {
      if (capture.sourceHashes === undefined) return Effect.void;
      if (value.inert !== 0) return Effect.fail(new McpFailure('capture-changed'));
      return check(['inventory', head], JSON.stringify(value.paths));
    };
    yield* checkInventory(inventory);
    if (capture.sourceHashes !== undefined)
      inventory.paths = inventory.paths.filter((path) => capture.sourceHashes?.has(JSON.stringify([head, path])));
    const coverage = capture.coverage ?? null;
    const captureIncomplete =
      (coverage?.omittedSourceFiles ?? 0) > 0 ||
      (coverage?.inertSymlinks ?? 0) > 0 ||
      (coverage?.inertSubmodules ?? 0) > 0;
    if (call.name === 'list_files') {
      const prefix = yield* checked(() => path(args.prefix, true));
      const matches = inventory.paths.filter((sourcePath) => sourcePath.startsWith(prefix));
      result = {
        files: matches.slice(0, limit),
        omitted: Math.max(0, matches.length - limit),
        inert: inventory.inert,
        coverage,
        complete: matches.length <= limit && inventory.inert === 0 && !captureIncomplete,
      };
    } else {
      const query = yield* checked(() => text(args.query));
      if (query.length === 0 || /[\r\n]/u.test(query)) return yield* Effect.fail(new McpFailure('invalid-query'));
      const matches: { path: string; line: number; text: string }[] = [];
      let omitted = inventory.inert;
      let capped = false;
      const readLimit = Math.min(MAX_CAPTURED_SOURCE_BYTES, allowance.limits.messageBytes);
      outer: for (const sourcePath of inventory.paths) {
        const source = yield* read(capture.sourceDirectory, sourcePath, readLimit).pipe(
          Effect.catchIf(
            (error) => error instanceof McpFailure && ['binary-source', 'source-byte-limit'].includes(error.code),
            (error) => {
              if (capture.sourceHashes === undefined) return Effect.void;
              // Every path in the bound search inventory was admitted as text within the capture limit.
              if (
                error instanceof McpFailure &&
                error.code === 'source-byte-limit' &&
                readLimit < MAX_CAPTURED_SOURCE_BYTES
              )
                return Effect.fail(error);
              return Effect.fail(new McpFailure('capture-changed'));
            },
          ),
        );
        if (source === undefined) {
          omitted++;
          continue;
        }
        yield* check([head, sourcePath], source);
        const lines = source.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
        for (let index = 0; index < lines.length; index++) {
          const line = lines[index];
          if (line?.includes(query)) {
            if (matches.length === limit) {
              capped = true;
              break outer;
            }
            matches.push({ path: sourcePath, line: index + 1, text: line });
          }
        }
      }
      result = withCitationLines(
        {
          matches,
          omittedFiles: omitted,
          capped,
          coverage,
          complete: omitted === 0 && !capped && !captureIncomplete,
        },
        matches,
        allowance.limits.messageBytes,
      );
    }
    if (capture.sourceHashes !== undefined) yield* checkInventory(yield* scan);
  } else return yield* Effect.fail(new McpFailure('unknown-captured-tool'));
  yield* checked(() => jsonBytes(result, allowance.limits.messageBytes));
  return result;
});
