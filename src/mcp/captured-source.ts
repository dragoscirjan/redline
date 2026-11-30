import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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
async function safePath(root: string, sourcePath: string): Promise<string> {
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
async function read(
  root: string,
  sourcePath: string,
  allowance: ToolAllowance,
  signal: AbortSignal,
  limit = allowance.limits.messageBytes,
): Promise<string> {
  signal.throwIfAborted();
  allowance.check();
  const destination = await safePath(root, sourcePath);
  const handle = await open(destination, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > limit) throw new McpFailure('source-byte-limit');
    const chunks: Buffer[] = [];
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      allowance.check();
      const chunk = Buffer.alloc(Math.min(65_536, limit + 1 - bytes));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      bytes += bytesRead;
      allowance.chargeBytes(bytesRead);
      if (bytes > limit) throw new McpFailure('source-byte-limit');
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const after = await handle.stat();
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
async function files(
  root: string,
  allowance: ToolAllowance,
  signal: AbortSignal,
): Promise<{ paths: string[]; inert: number }> {
  if ((await realpath(root)) !== resolve(root)) throw new McpFailure('symlink-denied');
  const paths: string[] = [];
  let entries = 0;
  let inert = 0;
  const visit = async (prefix: string, depth: number): Promise<void> => {
    if (depth > 32) throw new McpFailure('source-depth');
    const full = prefix === '' ? root : await safePath(root, prefix);
    if (!(await lstat(full)).isDirectory()) throw new McpFailure('symlink-denied');
    const directory = await opendir(full);
    for await (const entry of directory) {
      signal.throwIfAborted();
      allowance.check();
      if (++entries > 20_000) throw new McpFailure('source-file-limit');
      const sourcePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await visit(sourcePath, depth + 1);
      else if (entry.isFile()) paths.push(sourcePath);
      else inert++;
    }
  };
  await visit('', 0);
  return { paths: paths.sort(), inert };
}

export async function callCapturedTool(
  capture: CapturedRevision,
  call: CapturedToolCall,
  allowance: ToolAllowance,
  signal: AbortSignal,
): Promise<unknown> {
  keys(record(call), ['name', 'arguments']);
  jsonBytes(call.arguments, allowance.limits.argumentBytes);
  const args = record(call.arguments);
  let result: unknown;
  if (call.name === 'read_file') {
    keys(args, ['path', 'startLine', 'endLine']);
    const sourcePath = path(args.path);
    const start = integer(args.startLine, Number.MAX_SAFE_INTEGER);
    const end = integer(args.endLine, Number.MAX_SAFE_INTEGER);
    if (end < start || end - start >= 1000) throw new McpFailure('invalid-line-range');
    const source = await read(capture.sourceDirectory, sourcePath, allowance, signal);
    const lines = source.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
    if (start > lines.length && !(lines.length === 0 && start === 1)) throw new McpFailure('invalid-line-range');
    result = {
      path: sourcePath,
      startLine: start,
      endLine: Math.min(end, lines.length),
      text: lines.slice(start - 1, end).join(''),
      complete: true,
    };
  } else if (call.name === 'read_diff') {
    keys(args, ['fileId']);
    const fileId = text(args.fileId);
    if (!/^[0-9]{6}$/u.test(fileId)) throw new McpFailure('invalid-file-id');
    const raw = await read(
      capture.reviewDirectory,
      'manifest.json',
      allowance,
      signal,
      allowance.limits.transportBytes,
    );
    const manifest = record(JSON.parse(raw));
    jsonBytes(manifest, allowance.limits.transportBytes);
    if (manifest.version !== 2 || !Array.isArray(manifest.files) || manifest.files.length > 20_000)
      throw new McpFailure('invalid-manifest');
    const matches = manifest.files.map(record).filter((file) => file.id === fileId);
    const entry = matches[0];
    if (matches.length !== 1 || entry?.diffFile !== `diffs/${fileId}.diff`) throw new McpFailure('invalid-file-id');
    const diff = await read(capture.reviewDirectory, `diffs/${fileId}.diff`, allowance, signal);
    result = { fileId, text: diff, complete: true };
  } else if (call.name === 'list_files' || call.name === 'search') {
    keys(args, call.name === 'list_files' ? ['prefix', 'limit'] : ['query', 'limit']);
    const limit = integer(args.limit, 1000);
    const inventory = await files(capture.sourceDirectory, allowance, signal);
    const coverage = capture.coverage ?? null;
    const captureIncomplete =
      (coverage?.omittedSourceFiles ?? 0) > 0 ||
      (coverage?.inertSymlinks ?? 0) > 0 ||
      (coverage?.inertSubmodules ?? 0) > 0;
    if (call.name === 'list_files') {
      const prefix = path(args.prefix, true);
      const matches = inventory.paths.filter((sourcePath) => sourcePath.startsWith(prefix));
      result = {
        files: matches.slice(0, limit),
        omitted: Math.max(0, matches.length - limit),
        inert: inventory.inert,
        coverage,
        complete: matches.length <= limit && inventory.inert === 0 && !captureIncomplete,
      };
    } else {
      const query = text(args.query);
      if (query.length === 0 || query.length > 256 || /[\r\n]/u.test(query)) throw new McpFailure('invalid-query');
      const matches: { path: string; line: number; text: string }[] = [];
      let omitted = inventory.inert;
      let capped = false;
      outer: for (const sourcePath of inventory.paths) {
        let source: string;
        try {
          source = await read(capture.sourceDirectory, sourcePath, allowance, signal);
        } catch (error) {
          if (error instanceof McpFailure && ['binary-source', 'source-byte-limit'].includes(error.code)) {
            omitted++;
            continue;
          }
          throw error;
        }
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
      result = {
        matches,
        omittedFiles: omitted,
        capped,
        coverage,
        complete: omitted === 0 && !capped && !captureIncomplete,
      };
    }
  } else throw new McpFailure('unknown-captured-tool');
  jsonBytes(result, allowance.limits.messageBytes);
  return result;
}
