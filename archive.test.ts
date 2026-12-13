import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execaSync } from 'execa';
import { describe, expect, it } from 'vitest';

interface Snapshot {
  readonly original: string;
  readonly archived: string;
  readonly kind: 'file' | 'directory';
  readonly files: number;
  readonly sha256: string;
}
interface ArchiveException {
  readonly path: string;
  readonly baselineSha256: string;
  readonly retainedSha256: string | null;
  readonly decision: 'preserve-owner-edit' | 'retire-old-file';
  readonly reason: string;
}
interface ArchiveManifest {
  readonly baseline: string;
  readonly snapshots: readonly Snapshot[];
  readonly exceptions?: readonly ArchiveException[];
  readonly reuse: readonly { readonly source: string; readonly active: string }[];
}

const project = fileURLToPath(new URL('./', import.meta.url));
// Last snapshot before removal. Read raw Git blobs, never check out or execute the archived tree.
const revision = '27eac78d3bab6c304951cea776af92dc5ebce14b';
const git = (args: string[], input?: string) =>
  Buffer.from(
    execaSync('git', ['--no-replace-objects', ...args], {
      cwd: project,
      encoding: 'buffer',
      stripFinalNewline: false,
      maxBuffer: 16 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
    }).stdout,
  );

function archiveFiles(): Map<string, Buffer> {
  const tree = git(['ls-tree', '-rz', revision, '--', 'archive/pre-v4', 'src.pre-v4']);
  const entries = tree
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const [, id, path] = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/su.exec(entry) ?? [];
      if (!path || !id) throw new Error('Archive snapshots must contain only regular files');
      return { path, id };
    });
  // Batch all binary and text blobs in one process. Each size line precedes exactly that many bytes and a newline.
  const data = git(['cat-file', '--batch=%(objectsize)'], entries.map(({ id }) => id + '\n').join(''));
  const files = new Map<string, Buffer>();
  let offset = 0;
  for (const { path } of entries) {
    const end = data.indexOf(10, offset);
    const size = Number(data.toString('ascii', offset, end));
    if (end < 0 || !Number.isSafeInteger(size) || size < 0 || data[end + 1 + size] !== 10)
      throw new Error(`Invalid archive blob for ${path}`);
    files.set(path, data.subarray(end + 1, end + 1 + size));
    offset = end + 2 + size;
  }
  if (offset !== data.length) throw new Error('Unexpected archive data');
  return files;
}

const archive = archiveFiles();
const inventory = archive.get('archive/pre-v4/manifest.json');
if (inventory === undefined) throw new Error('Missing historical archive inventory');
const manifest: ArchiveManifest = JSON.parse(inventory.toString('utf8'));
const exceptions = manifest.exceptions ?? [];
const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

function snapshotFiles(snapshot: Snapshot): Map<string, string> {
  const files = new Map<string, string>();
  const prefix = snapshot.archived + '/';
  for (const [path, data] of archive) {
    if (snapshot.kind === 'file' && path === snapshot.archived) files.set('', sha256(data));
    if (snapshot.kind === 'directory' && path.startsWith(prefix)) files.set(path.slice(prefix.length), sha256(data));
  }
  return files;
}

describe('parked baseline inventory', () => {
  it('records only the owner-approved retained edit and obsolete-file deletion', () => {
    expect(manifest.baseline).toBe('8986941ea0294b6da356ec6dd6aa43bfc047ad49');
    expect(exceptions.map((entry) => [entry.path, entry.decision])).toEqual([
      ['archive/pre-v4/mise.toml', 'preserve-owner-edit'],
      ['archive/pre-v4/github/action.yaml.old', 'retire-old-file'],
    ]);
    for (const entry of exceptions) {
      expect(entry.baselineSha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(entry.reason.length).toBeGreaterThan(0);
      const retained = archive.get(entry.path);
      expect(retained === undefined ? null : sha256(retained)).toBe(entry.retainedSha256);
      expect(
        manifest.snapshots.filter(
          (snapshot) =>
            entry.path === snapshot.archived ||
            (snapshot.kind === 'directory' && entry.path.startsWith(snapshot.archived + '/')),
        ),
      ).toHaveLength(1);
    }
  });

  it.each(manifest.snapshots)('verifies $archived against its recorded identity and exceptions', (snapshot) => {
    const files = snapshotFiles(snapshot);
    for (const entry of exceptions) {
      const belongs =
        entry.path === snapshot.archived ||
        (snapshot.kind === 'directory' && entry.path.startsWith(snapshot.archived + '/'));
      if (!belongs) continue;
      const path = snapshot.kind === 'file' ? '' : entry.path.slice(snapshot.archived.length + 1);
      expect(files.get(path)).toBe(entry.retainedSha256 ?? undefined);
      // Reconstruct the baseline hash without overwriting the retained archive.
      files.set(path, entry.baselineSha256);
    }
    expect(files.size).toBe(snapshot.files);
    const hash =
      snapshot.kind === 'file'
        ? files.get('')
        : createHash('sha256')
            .update(
              [...files]
                .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
                .map(([path, digest]) => path + '\\0' + digest + '\\n')
                .join(''),
            )
            .digest('hex');
    expect(hash).toBe(snapshot.sha256);
  });

  it.each(manifest.reuse)('resolves the historical and active paths for $active', (entry) => {
    expect(archive.has(entry.source) || [...archive.keys()].some((path) => path.startsWith(entry.source + '/'))).toBe(
      true,
    );
    expect(existsSync(join(project, entry.active))).toBe(true);
  });

  it('keeps historical project instructions in reference-named snapshots', () => {
    const instructions = manifest.snapshots.filter((snapshot) =>
      ['AGENTS.md', 'CONTRIBUTING.md', 'VALIDATION.md'].includes(snapshot.original),
    );
    expect(instructions).toHaveLength(3);
    for (const snapshot of instructions) expect(snapshot.archived).toMatch(/\.reference\.md$/u);
  });
});
