import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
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
// This is the committed archive inventory, not an input accepted by the runtime.
const manifest: ArchiveManifest = JSON.parse(readFileSync(join(project, 'archive/pre-v4/manifest.json'), 'utf8'));
const exceptions = manifest.exceptions ?? [];
const sha256 = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

function snapshotFiles(snapshot: Snapshot): Map<string, string> {
  const root = join(project, snapshot.archived);
  if (snapshot.kind === 'file') {
    expect(lstatSync(root).isFile()).toBe(true);
    return new Map([['', sha256(root)]]);
  }
  const files = new Map<string, string>();
  function visit(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else {
        expect(entry.isFile(), 'Archive snapshots must not follow symlinks').toBe(true);
        files.set(relative(root, path).replaceAll('\\', '/'), sha256(path));
      }
    }
  }
  visit(root);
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
      expect(
        entry.retainedSha256 === null ? existsSync(join(project, entry.path)) : sha256(join(project, entry.path)),
      ).toBe(entry.retainedSha256 === null ? false : entry.retainedSha256);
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
    expect(existsSync(join(project, entry.source))).toBe(true);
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
