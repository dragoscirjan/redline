import { constants } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { vi } from 'vitest';

export const unitSource = resolve('/unit-capture/source');
export const unitBundle = resolve('/unit-capture/bundle');
export function fileStat(size: number, mtimeMs = 0) {
  return { size, mtimeMs, ctimeMs: 0, dev: 1, ino: 1, isFile: () => true };
}
export function directoryEntry(name: string, kind: 'file' | 'directory' | 'link' = 'file') {
  return { name, isFile: () => kind === 'file', isDirectory: () => kind === 'directory' };
}
export function memoryDirectory(entries: AsyncGenerator<ReturnType<typeof directoryEntry>, void>) {
  return {
    async read() {
      const entry = await entries.next();
      return entry.done ? null : entry.value;
    },
    async close() {
      await entries.return();
    },
  };
}

export class MemoryHandle {
  private offset = 0;
  readonly stat;
  readonly close = vi.fn(async () => undefined);
  readonly read;
  constructor(data: Buffer) {
    this.stat = vi.fn(async () => fileStat(data.length));
    this.read = vi.fn(async (buffer: Buffer, offset: number, length: number, _position: number | null) => {
      const bytesRead = data.copy(buffer, offset, this.offset, this.offset + length);
      this.offset += bytesRead;
      return { bytesRead };
    });
  }
}

const handles: MemoryHandle[] = [];

/** In-memory OS boundary; no disk reads, writes or descriptors are used by unit tests. */
export const memoryFs = {
  files: new Map<string, Buffer>(),
  directories: new Set<string>(),
  links: new Set<string>(),
  handles,
  realpath: vi.fn<(path: string) => Promise<string>>(),
  lstat:
    vi.fn<
      (
        path: string,
      ) => Promise<{ isDirectory(): boolean; isSymbolicLink(): boolean; isFile(): boolean; dev: number; ino: number }>
    >(),
  open: vi.fn<(path: string, flags: number) => Promise<MemoryHandle>>(),
  opendir: vi.fn<(path: string) => Promise<ReturnType<typeof memoryDirectory>>>(),
  put(path: string, value: string | Buffer): void {
    this.files.set(path, typeof value === 'string' ? Buffer.from(value) : value);
    for (let parent = dirname(path); !this.directories.has(parent); parent = dirname(parent)) {
      this.directories.add(parent);
      if (dirname(parent) === parent) break;
    }
  },
  reset(): void {
    this.files.clear();
    this.directories.clear();
    this.links.clear();
    this.handles.length = 0;
    this.directories.add(unitSource);
    this.directories.add(unitBundle);
    this.realpath.mockReset().mockImplementation(async (path) => path);
    this.lstat.mockReset().mockImplementation(async (path) => ({
      isDirectory: () => this.directories.has(path) && !this.links.has(path),
      isSymbolicLink: () => this.links.has(path),
      isFile: () => this.files.has(path) && !this.links.has(path),
      dev: 1,
      ino: 1,
    }));
    this.open.mockReset().mockImplementation(async (path, flags) => {
      if (this.links.has(path) && (flags & constants.O_NOFOLLOW) !== 0) throw new Error('ELOOP');
      const data = this.files.get(path);
      if (data === undefined) throw new Error('ENOENT');
      const handle = new MemoryHandle(data);
      this.handles.push(handle);
      return handle;
    });
    this.opendir.mockReset().mockImplementation(async (path) => {
      const entries = new Map<string, ReturnType<typeof directoryEntry>>();
      for (const directory of this.directories)
        if (directory !== path && dirname(directory) === path)
          entries.set(directory, directoryEntry(directory.slice(path.length + 1), 'directory'));
      for (const file of this.files.keys())
        if (dirname(file) === path) entries.set(file, directoryEntry(file.slice(path.length + 1)));
      for (const link of this.links)
        if (dirname(link) === path) entries.set(link, directoryEntry(link.slice(path.length + 1), 'link'));
      return memoryDirectory(
        (async function* () {
          yield* entries.values();
        })(),
      );
    });
    this.put(join(unitSource, 'example.ts'), 'first\r\nsecond needle\nthird needle');
    this.put(join(unitSource, 'nested', 'other.ts'), 'other needle\n');
    this.put(
      join(unitBundle, 'manifest.json'),
      '{"version":2,"files":[{"id":"000001","diffFile":"diffs/000001.diff"}]}',
    );
    this.put(join(unitBundle, 'diffs', '000001.diff'), '@@ -1 +1 @@\n-old\n+new\n');
  },
};
