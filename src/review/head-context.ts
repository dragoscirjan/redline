import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import { readCapturedText, safeCapturedPath } from '../revision-source/files.ts';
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
  fileBytes: 128 * 1024,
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

async function capturedTexts(
  bundle: ReviewBundle,
  stop: () => boolean,
  signal: AbortSignal,
): Promise<Map<string, CapturedText>> {
  const texts = new Map<string, CapturedText>();
  const pending = [''];
  let directories = 0;
  let files = 0;
  let bytes = 0;
  while (pending.length && directories++ < LIMITS.directories && !stop()) {
    const relative = pending.shift()!;
    try {
      const full = relative ? await safeCapturedPath(bundle.sourceRoot, relative) : bundle.sourceRoot;
      if ((await realpath(full)) !== full || !(await lstat(full)).isDirectory()) continue;
      const directory = await opendir(full);
      const entries: Dirent[] = [];
      for await (const entry of directory) {
        entries.push(entry);
        if (entries.length > 4096) break;
      }
      if (entries.length > 4096) continue;
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        if (stop() || files >= LIMITS.files || bytes >= LIMITS.totalBytes) break;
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
        try {
          const text = await readCapturedText(bundle.sourceRoot, path, LIMITS.fileBytes, signal);
          if (
            bundle.sourceHashes.get(JSON.stringify([bundle.manifest.head, path])) !==
            createHash('sha256').update(text).digest('hex')
          )
            continue;
          const data = Buffer.from(text);
          bytes += data.byteLength;
          if (bytes > LIMITS.totalBytes || data.byteLength > LIMITS.fileBytes) break;
          if (text.includes('\0')) continue;
          const sourceLines = text.split('\n');
          if (sourceLines.at(-1) === '') sourceLines.pop();
          const lines = sourceLines.slice(0, 4096).map((line) => line);
          const imports: { specifier: string; line: number }[] = [];
          for (const [index, line] of lines.entries()) {
            if (imports.length >= LIMITS.imports) break;
            // Literal relative ESM imports/re-exports only. Comments, aliases,
            // dynamic imports, package exports and runtime resolution are not inferred.
            if (line.length > LIMITS.importLineCharacters) continue;
            const match = /^\s*(?:import|export)\s+(?:[^'"\r\n]*?\sfrom\s*)?['"](\.[^'"\r\n]{1,256})['"]/u.exec(line);
            if (match) imports.push({ specifier: match[1]!, line: index + 1 });
          }
          texts.set(path, { lines, imports });
        } catch {
          /* Unsafe, non-UTF8, missing or oversized source remains unavailable. */
        }
      }
    } catch {
      /* Captured omissions never become evidence of absence. */
    }
    pending.sort();
  }
  return texts;
}

function importTarget(from: string, specifier: string, texts: ReadonlyMap<string, CapturedText>): string | undefined {
  const path = posix.normalize(posix.join(posix.dirname(from), specifier));
  if (path.startsWith('../') || posix.isAbsolute(path) || path.includes('\\')) return undefined;
  const stem = path.replace(/\.(?:mjs|cjs|js|jsx)$/u, '');
  return [path, ...EXTENSIONS.map((ext) => stem + ext), ...EXTENSIONS.map((ext) => path + '/index' + ext)].find(
    (item) => texts.has(item),
  );
}

export async function staticHeadContext(
  bundle: ReviewBundle,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, readonly RelatedSpan[]>> {
  const texts = await capturedTexts(bundle, () => signal.aborted, signal);
  signal.throwIfAborted();
  const edges = [...texts].flatMap(([from, source]) =>
    source.imports.flatMap((item) => {
      const to = importTarget(from, item.specifier, texts);
      return to === undefined ? [] : [{ from, to, line: item.line }];
    }),
  );
  const result = new Map<string, readonly RelatedSpan[]>();
  let bytes = 0;
  for (const file of bundle.manifest.files) {
    signal.throwIfAborted();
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
}
