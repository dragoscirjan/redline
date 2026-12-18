import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import { Effect } from 'effect';
import {
  MAX_CAPTURED_SOURCE_BYTES,
  forEachDirectoryEntry,
  readCapturedTextEffect,
  safeCapturedPathEffect,
} from '../revision-source/files.ts';
import type { ReviewBundle } from './bundle.ts';
// Bounded lexical discovery adapted from the parked static-head fallback.
export interface RelatedSpan {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly content: string;
  readonly revision: string;
  readonly reason: string;
}
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const LIMITS = {
  files: 512,
  directories: 256,
  depth: 12,
  fileBytes: MAX_CAPTURED_SOURCE_BYTES,
  totalBytes: 8 * 1024 * 1024,
  imports: 32,
  importLineCharacters: 1_024,
  related: 4,
  spanBytes: 8 * 1024,
};
interface CapturedText {
  readonly lines: readonly string[];
  readonly imports: readonly { specifier: string; line: number }[];
}

function parseText(text: string): CapturedText {
  const sourceLines = text.split('\n');
  if (sourceLines.at(-1) === '') sourceLines.pop();
  const lines = sourceLines.slice(0, 4096);
  const imports: { specifier: string; line: number }[] = [];
  for (const [index, line] of lines.entries()) {
    if (imports.length >= LIMITS.imports) break;
    // Literal relative ESM imports/re-exports only. Comments, aliases,
    // dynamic imports, package exports and runtime resolution are not inferred.
    if (line.length > LIMITS.importLineCharacters) continue;
    const match = /^\s*(?:import|export)\s+(?:[^'"\r\n]*?\sfrom\s*)?['"](\.[^'"\r\n]{1,256})['"]/u.exec(line);
    if (match?.[1]) imports.push({ specifier: match[1], line: index + 1 });
  }

  return { lines, imports };
}

const listDirectory = Effect.fnUntraced(function* (root: string, relative: string) {
  const full = relative ? yield* safeCapturedPathEffect(root, relative) : root;
  if (
    (yield* Effect.tryPromise(() => realpath(full))) !== full ||
    !(yield* Effect.tryPromise(() => lstat(full))).isDirectory()
  )
    return [];
  const entries: Dirent[] = [];
  yield* forEachDirectoryEntry(full, (entry) => {
    if (entries.length >= 4096) return Effect.fail(new Error('Directory entry limit'));
    entries.push(entry);
    return Effect.void;
  });
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
});

const capturedTexts = Effect.fnUntraced(function* (bundle: ReviewBundle) {
  const texts = new Map<string, CapturedText>();
  const pending = [''];
  let files = 0;
  let bytes = 0;
  for (let directories = 0; directories < LIMITS.directories; directories++) {
    const relative = pending.shift();
    if (relative === undefined) break;
    // Unavailable directories and unsafe or oversized text are omissions, not evidence of absence.
    const entries = yield* listDirectory(bundle.sourceRoot, relative).pipe(Effect.orElseSucceed(() => []));
    for (const entry of entries) {
      if (files >= LIMITS.files || bytes >= LIMITS.totalBytes) return texts;
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        path.split('/').length < LIMITS.depth &&
        pending.length < LIMITS.directories
      )
        pending.push(path);
      if (!entry.isFile() || !EXTENSIONS.some((ext) => path.endsWith(ext))) continue;
      files += 1;

      const text = yield* readCapturedTextEffect(bundle.sourceRoot, path, LIMITS.fileBytes).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (
        text === undefined ||
        bundle.sourceHashes.get(JSON.stringify([bundle.manifest.head, path])) !==
          createHash('sha256').update(text).digest('hex')
      )
        continue;
      bytes += Buffer.byteLength(text);
      if (bytes > LIMITS.totalBytes) return texts;
      texts.set(path, parseText(text));
    }
    pending.sort();
  }
  return texts;
});

function importTarget(from: string, specifier: string, texts: ReadonlyMap<string, CapturedText>): string | undefined {
  const path = posix.normalize(posix.join(posix.dirname(from), specifier));
  if (path.startsWith('../') || posix.isAbsolute(path) || path.includes('\\')) return undefined;
  const stem = path.replace(/\.(?:mjs|cjs|js|jsx)$/u, '');
  return [path, ...EXTENSIONS.map((ext) => stem + ext), ...EXTENSIONS.map((ext) => path + '/index' + ext)].find(
    (item) => texts.has(item),
  );
}

export const staticHeadContext = Effect.fnUntraced(function* (bundle: ReviewBundle) {
  const texts = yield* capturedTexts(bundle);
  const edges = [...texts].flatMap(([from, source]) =>
    source.imports.flatMap((item) => {
      const to = importTarget(from, item.specifier, texts);
      return to === undefined ? [] : [{ from, to, line: item.line }];
    }),
  );
  const result = new Map<string, readonly RelatedSpan[]>();
  let bytes = 0;
  for (const file of bundle.manifest.files) {
    if (!file.reviewed || file.newPath === null || file.binary) continue;
    const related: RelatedSpan[] = [];
    let fileBytes = 0;
    for (const edge of edges) {
      const incoming: boolean = edge.to === file.newPath;
      const path: string | undefined = incoming ? edge.from : edge.from === file.newPath ? edge.to : undefined;
      if (path === undefined || path === file.newPath || related.some((span) => span.path === path)) continue;
      const source = texts.get(path);
      if (source === undefined) continue;
      const startLine = Math.max(1, incoming ? edge.line - 8 : 1),
        endLine = Math.min(source.lines.length, startLine + 39);
      const content = source.lines.slice(startLine - 1, endLine).join('\n'),
        size = Buffer.byteLength(content);
      if (size > LIMITS.spanBytes || fileBytes + size > 24 * 1024 || bytes + size > 48 * 1024) continue;
      related.push({
        path,
        startLine,
        endLine,
        content,
        revision: bundle.manifest.head,
        reason: 'Captured-head literal import candidate, not a verified call path or exhaustive search.',
      });
      fileBytes += size;
      bytes += size;
      if (related.length >= LIMITS.related) break;
    }
    result.set(file.id, related);
  }
  return result;
});
