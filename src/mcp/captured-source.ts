import { createHash } from 'node:crypto';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { readCapturedText, safeCapturedPath as safePath } from '../revision-source/files.ts';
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
async function read(
  root: string,
  sourcePath: string,
  allowance: ToolAllowance,
  signal: AbortSignal,
  limit = allowance.limits.messageBytes,
): Promise<string> {
  return readCapturedText(root, sourcePath, limit, signal, () => allowance.check());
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

export async function callCapturedTool(
  capture: CapturedRevision,
  call: CapturedToolCall,
  allowance: ToolAllowance,
  signal: AbortSignal,
): Promise<unknown> {
  keys(record(call), ['name', 'arguments']);
  jsonBytes(call.arguments, allowance.limits.argumentBytes);
  const args = record(call.arguments);
  const check = (key: readonly (string | undefined)[], value: string): void => {
    if (
      capture.sourceHashes !== undefined &&
      capture.sourceHashes.get(JSON.stringify(key)) !== createHash('sha256').update(value).digest('hex')
    )
      throw new McpFailure('capture-changed');
  };
  let result: unknown;
  if (call.name === 'read_file') {
    keys(args, ['path', 'startLine', 'endLine']);
    const sourcePath = path(args.path);
    const start = integer(args.startLine, Number.MAX_SAFE_INTEGER);
    const end = integer(args.endLine, Number.MAX_SAFE_INTEGER);
    if (end < start) throw new McpFailure('invalid-line-range');
    const source = await read(capture.sourceDirectory, sourcePath, allowance, signal);
    check([capture.contextSnapshot?.head, sourcePath], source);
    const lines = source.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
    if (start > lines.length && !(lines.length === 0 && start === 1)) throw new McpFailure('invalid-line-range');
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
    check(['manifest'], raw);
    const manifest = record(JSON.parse(raw));
    jsonBytes(manifest, allowance.limits.transportBytes);
    if (manifest.version !== 2 || !Array.isArray(manifest.files) || manifest.files.length > 20_000)
      throw new McpFailure('invalid-manifest');
    const matches = manifest.files.map(record).filter((file) => file.id === fileId);
    const entry = matches[0];
    if (matches.length !== 1 || entry?.diffFile !== `diffs/${fileId}.diff`) throw new McpFailure('invalid-file-id');
    const diff = await read(capture.reviewDirectory, `diffs/${fileId}.diff`, allowance, signal);
    check(['diff', fileId], diff);
    result = { fileId, text: diff, complete: true };
  } else if (call.name === 'list_files' || call.name === 'search') {
    keys(args, call.name === 'list_files' ? ['prefix', 'limit'] : ['query', 'limit']);
    const limit = integer(args.limit, Number.MAX_SAFE_INTEGER);
    const inventory = await files(capture.sourceDirectory, allowance, signal);
    const head = capture.contextSnapshot?.head;
    const checkInventory = (value: { paths: string[]; inert: number }): void => {
      if (capture.sourceHashes === undefined) return;
      if (value.inert !== 0) throw new McpFailure('capture-changed');
      check(['inventory', head], JSON.stringify(value.paths));
    };
    checkInventory(inventory);
    if (capture.sourceHashes !== undefined)
      inventory.paths = inventory.paths.filter((path) => capture.sourceHashes?.has(JSON.stringify([head, path])));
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
      if (query.length === 0 || /[\r\n]/u.test(query)) throw new McpFailure('invalid-query');
      const matches: { path: string; line: number; text: string }[] = [];
      let omitted = inventory.inert;
      let capped = false;
      outer: for (const sourcePath of inventory.paths) {
        let source: string;
        try {
          source = await read(capture.sourceDirectory, sourcePath, allowance, signal);
          check([capture.contextSnapshot?.head, sourcePath], source);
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
    if (capture.sourceHashes !== undefined) checkInventory(await files(capture.sourceDirectory, allowance, signal));
  } else throw new McpFailure('unknown-captured-tool');
  jsonBytes(result, allowance.limits.messageBytes);
  return result;
}
