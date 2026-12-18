/** Git object adapter. Scratch metadata never reads repository config or attributes. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { Effect, Exit } from 'effect';
import { buildBundle, MAX_CAPTURE_FILES, type BundleGit } from '../context-bundle.ts';
import { fileOperation, MAX_CAPTURED_SOURCE_BYTES } from './files.ts';
import {
  executable,
  GitCommand,
  gitEnvironment,
  inside,
  LocalOperationError,
  repositoryRootEffect,
} from './process.ts';
import type { CaptureRequest, CapturedRevision, RevisionSource } from './types.ts';

const MAX_FILES = MAX_CAPTURE_FILES;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const decode = new TextDecoder('utf-8', { fatal: true });
const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
interface Entry {
  readonly mode: string;
  readonly oid: string;
  readonly path: string;
}

/** Git terminates path output with a newline; other whitespace belongs to the path. */
function decodeGit(raw: Buffer): Effect.Effect<string, LocalOperationError> {
  return Effect.try({
    try: () => decode.decode(raw),
    catch: () => new LocalOperationError('Git returned invalid UTF-8'),
  });
}
const gitPath = Effect.fnUntraced(function* (raw: Buffer) {
  const value = yield* decodeGit(raw);
  if (!value.endsWith('\n')) return yield* Effect.fail(new LocalOperationError('Git returned an unterminated path'));
  const ending = process.platform === 'win32' && value.endsWith('\r\n') ? 2 : 1;
  return value.slice(0, -ending);
});

function missing(error: Error): boolean {
  return 'code' in error && error.code === 'ENOENT';
}

function openSource(path: string) {
  return fileOperation(() => open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK));
}

/** Hash raw index bytes without following links or retaining unbounded index extensions. */
const indexDigest = Effect.fnUntraced(function* (path: string) {
  return yield* Effect.acquireUseRelease(
    openSource(path).pipe(
      Effect.catchIf(missing, () => Effect.succeed(undefined)),
      Effect.mapError(() => new LocalOperationError('Git index is unsafe or unreadable')),
    ),
    (handle) =>
      Effect.gen(function* () {
        if (handle === undefined) return digest(Buffer.alloc(0));
        const before = yield* fileOperation(() => handle.stat());
        if (!before.isFile()) return yield* Effect.fail(new LocalOperationError('Git index must be a regular file'));
        if (before.size > MAX_FILE_BYTES)
          return yield* Effect.fail(new LocalOperationError('Git index exceeds its byte limit'));
        const hash = createHash('sha256');
        const buffer = Buffer.alloc(64 * 1024);
        let bytes = 0;
        while (true) {
          const { bytesRead } = yield* fileOperation(() =>
            handle.read(buffer, 0, Math.min(buffer.length, MAX_FILE_BYTES + 1 - bytes), null),
          );
          if (bytesRead === 0) break;
          bytes += bytesRead;
          if (bytes > MAX_FILE_BYTES)
            return yield* Effect.fail(new LocalOperationError('Git index exceeds its byte limit'));
          hash.update(buffer.subarray(0, bytesRead));
        }
        const after = yield* fileOperation(() => handle.stat());
        if (
          bytes !== before.size ||
          before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs ||
          before.ctimeMs !== after.ctimeMs
        ) {
          return yield* Effect.fail(new LocalOperationError('Git index changed during capture'));
        }
        return hash.digest('hex');
      }),
    (handle) => (handle ? fileOperation(() => handle.close()) : Effect.void),
  );
});

const entries = Effect.fnUntraced(function* (
  raw: Buffer,
  index: boolean,
): Effect.fn.Return<Entry[], LocalOperationError> {
  const values = (yield* decodeGit(raw)).split('\0').filter(Boolean);
  if (values.length > MAX_FILES)
    return yield* Effect.fail(new LocalOperationError('Git capture exceeded its file count limit'));
  const parsed: Entry[] = [];
  for (const value of values) {
    const match = (
      index ? /^(\d{6}) ([0-9a-f]{40,64}) (\d)\t(.+)$/su : /^(\d{6}) (?:blob|commit) ([0-9a-f]{40,64})\t(.+)$/su
    ).exec(value);
    if (match === null || (index && match[3] !== '0'))
      return yield* Effect.fail(new LocalOperationError('unmerged or unsupported Git index/tree'));
    const path = match[index ? 4 : 3]!;
    if (
      isAbsolute(path) ||
      path.split('/').some((part) => part === '..' || part.toLowerCase() === '.git') ||
      path.includes('\\')
    ) {
      return yield* Effect.fail(new LocalOperationError('unsafe Git capture path'));
    }
    parsed.push({ mode: match[1]!, oid: match[2]!, path });
  }
  return parsed;
});

const fileBytes = Effect.fnUntraced(function* (root: string, path: string) {
  const full = resolve(root, path);
  if (!inside(root, full)) return yield* Effect.fail(new LocalOperationError('source path escaped repository'));
  // Do not follow directory symlinks or final-component symlinks into source data.
  const parent = yield* fileOperation(() => realpath(dirname(full))).pipe(Effect.catchIf(missing, () => Effect.void));
  if (parent === undefined) return null;
  if (!inside(root, parent) || parent !== dirname(full))
    return yield* Effect.fail(new LocalOperationError('source directory symlink is not traversable'));
  const info = yield* fileOperation(() => lstat(full)).pipe(Effect.catchIf(missing, () => Effect.void));
  if (info === undefined) return null;
  if (info.isSymbolicLink()) return { data: Buffer.from(yield* fileOperation(() => readlink(full))), mode: '120000' };
  if (!info.isFile() || info.size > MAX_FILE_BYTES)
    return yield* Effect.fail(new LocalOperationError('unsupported or oversized working-tree file'));
  return yield* Effect.acquireUseRelease(
    openSource(full),
    (handle) =>
      Effect.gen(function* () {
        const before = yield* fileOperation(() => handle.stat());
        if (!before.isFile() || before.size > MAX_FILE_BYTES)
          return yield* Effect.fail(new LocalOperationError('source changed during capture'));
        const chunks: Buffer[] = [];
        let bytes = 0;
        while (true) {
          const buffer = Buffer.alloc(Math.min(64 * 1024, MAX_FILE_BYTES + 1 - bytes));
          const { bytesRead } = yield* fileOperation(() => handle.read(buffer));
          if (bytesRead === 0) break;
          bytes += bytesRead;
          if (bytes > MAX_FILE_BYTES)
            return yield* Effect.fail(new LocalOperationError('working-tree file exceeded its byte limit'));
          chunks.push(buffer.subarray(0, bytesRead));
        }
        const data = Buffer.concat(chunks);
        const after = yield* fileOperation(() => handle.stat());
        if (
          data.length > MAX_FILE_BYTES ||
          before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs ||
          before.ctimeMs !== after.ctimeMs ||
          before.ino !== info.ino ||
          (yield* fileOperation(() => realpath(dirname(full)))) !== parent
        )
          return yield* Effect.fail(new LocalOperationError('source changed during capture'));
        return { data, mode: (before.mode & 0o111) === 0 ? '100644' : '100755' };
      }),
    (handle) => fileOperation(() => handle.close()),
  );
});

/** Shallow grafts are history data, not repository configuration. Copy only bounded commit IDs. */
const shallowBoundary = Effect.fnUntraced(function* (git: GitCommand, root: string, oidLength: number) {
  const path = resolve(root, yield* gitPath(yield* git.run(['rev-parse', '--git-path', 'shallow'])));
  const maximumBytes = MAX_FILES * (oidLength + 2);
  const info = yield* fileOperation(() => lstat(path)).pipe(Effect.catchIf(missing, () => Effect.void));
  if (info === undefined) return undefined;
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > maximumBytes) {
    return yield* Effect.fail(new LocalOperationError('unsafe or oversized Git shallow boundary'));
  }
  return yield* Effect.acquireUseRelease(
    openSource(path),
    (handle) =>
      Effect.gen(function* () {
        const before = yield* fileOperation(() => handle.stat());
        if (
          !before.isFile() ||
          before.nlink !== 1 ||
          before.size > maximumBytes ||
          before.ino !== info.ino ||
          before.dev !== info.dev
        )
          return yield* Effect.fail(new LocalOperationError('Git shallow boundary changed during capture'));
        const buffer = Buffer.alloc(maximumBytes + 1);
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = yield* fileOperation(() => handle.read(buffer, length, buffer.length - length, null));
          if (bytesRead === 0) break;
          length += bytesRead;
        }
        const after = yield* fileOperation(() => handle.stat());
        if (
          length > maximumBytes ||
          before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs ||
          before.ctimeMs !== after.ctimeMs
        ) {
          return yield* Effect.fail(new LocalOperationError('Git shallow boundary changed or exceeded its byte limit'));
        }
        const data = buffer.subarray(0, length);
        const lines = data.toString('utf8').split('\n');
        if (lines.at(-1) === '') lines.pop();
        const oid = new RegExp('^[0-9a-f]{' + oidLength + '}$', 'u');
        if (lines.length > MAX_FILES || lines.some((line) => !oid.test(line.replace(/\r$/u, '')))) {
          return yield* Effect.fail(new LocalOperationError('invalid Git shallow boundary'));
        }
        return data;
      }),
    (handle) => fileOperation(() => handle.close()),
  );
});

const selectRevisions = Effect.fnUntraced(function* (
  options: CaptureRequest,
  root: string,
  original: GitCommand,
  originalHead: string,
  git: GitCommand,
) {
  // Revision expressions and object reads happen only in metadata with no
  // remotes, promisor configuration, hooks, or executable filter drivers.
  const resolveCommit = Effect.fnUntraced(function* (ref: string) {
    if (ref.length > 1024 || /\p{Cc}/u.test(ref))
      return yield* Effect.fail(new LocalOperationError('invalid revision'));
    return (yield* decodeGit(yield* git.run(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]))).trim();
  });
  const requestedBase = yield* resolveCommit(options.base);
  const requestedHead = yield* resolveCommit(options.target.kind === 'revision' ? options.target.head : 'HEAD');
  let base = requestedBase;
  let head = requestedHead;
  let ignoredUntracked: string[] = [];
  let capturedIndex: string | undefined;
  if (options.target.kind === 'revision' && options.target.comparison === 'merge-base') {
    const bases = decode
      .decode(yield* git.run(['merge-base', '--all', requestedBase, requestedHead]))
      .trim()
      .split('\n');
    if (bases.length !== 1)
      return yield* Effect.fail(
        new LocalOperationError('comparison has multiple merge bases; select --comparison direct'),
      );
    base = bases[0]!;
  } else if (options.target.kind === 'worktree') {
    const target = options.target;
    const indexFile = resolve(root, yield* gitPath(yield* original.run(['rev-parse', '--git-path', 'index'])));
    capturedIndex = yield* indexDigest(indexFile);
    const debug = (yield* original.run(['ls-files', '--debug'])).toString('utf8');
    if (
      [...debug.matchAll(/flags: ([0-9a-f]+)/gu)].some((match) => (Number.parseInt(match[1]!, 16) & 0x60000000) !== 0)
    ) {
      return yield* Effect.fail(
        new LocalOperationError('intent-to-add and sparse indexes require staging/materialization before review'),
      );
    }
    const indexBefore = yield* original.run(['ls-files', '--stage', '-z']);
    const indexEntries = yield* entries(indexBefore, true);
    const indexedModes = new Map(indexEntries.map((entry) => [entry.path, entry.mode]));
    // Rebuild the index from object IDs: no copied index extensions, hooks, filters, or fsmonitor state.
    yield* git.run(['read-tree', '--empty']);
    yield* git.run(['update-index', '-z', '--index-info'], indexBefore);
    const indexTree = (yield* decodeGit(yield* git.run(['write-tree']))).trim();
    const commit = Effect.fnUntraced(function* (tree: string, parent: string) {
      return decode
        .decode(
          yield* git.run(['commit-tree', tree, '-p', parent], Buffer.from('Redline captured state\n'), {
            GIT_AUTHOR_NAME: 'Redline',
            GIT_AUTHOR_EMAIL: 'redline@localhost',
            GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
            GIT_COMMITTER_NAME: 'Redline',
            GIT_COMMITTER_EMAIL: 'redline@localhost',
            GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
          }),
        )
        .trim();
    });
    if (target.mode === 'unstaged') base = yield* commit(indexTree, requestedBase);
    if (target.mode === 'staged') head = yield* commit(indexTree, base);
    else {
      const untrackedBefore = yield* original.run(['ls-files', '--others', '--exclude-standard', '-z']);
      const untracked = (yield* decodeGit(untrackedBefore)).split('\0').filter(Boolean);
      if (untracked.length > MAX_FILES)
        return yield* Effect.fail(new LocalOperationError('untracked file selection exceeded its count limit'));
      ignoredUntracked = target.untracked ? [] : untracked;
      const paths = [
        ...indexEntries.filter((entry) => entry.mode !== '160000').map((entry) => entry.path),
        ...(target.untracked ? untracked : []),
      ];
      if (paths.length > MAX_FILES)
        return yield* Effect.fail(new LocalOperationError('working-tree capture exceeded its file count limit'));
      const fingerprints = new Map<string, string>();
      let bytes = 0;
      for (const path of paths) {
        const captured = yield* fileBytes(root, path);
        fingerprints.set(path, captured === null ? 'absent' : `${captured.mode}:${digest(captured.data)}`);
        if (captured === null) yield* git.run(['update-index', '--force-remove', '--', path]);
        else {
          bytes += captured.data.length;
          if (bytes > MAX_TOTAL_BYTES)
            return yield* Effect.fail(new LocalOperationError('working-tree capture exceeded its total byte limit'));
          const oid = (yield* decodeGit(yield* git.run(['hash-object', '-w', '--stdin'], captured.data))).trim();
          // Windows working-file permissions do not encode Git executable modes.
          const mode =
            process.platform === 'win32' && captured.mode !== '120000'
              ? (indexedModes.get(path) ?? captured.mode)
              : captured.mode;
          yield* git.run(['update-index', '--add', '--cacheinfo', mode, oid, path]);
        }
      }
      const tree = (yield* decodeGit(yield* git.run(['write-tree']))).trim();
      head = yield* commit(tree, base);
      // Read bytes again, not just timestamps: concurrent same-size writes must not pass.
      for (const [path, fingerprint] of fingerprints) {
        const current = yield* fileBytes(root, path);
        if ((current === null ? 'absent' : `${current.mode}:${digest(current.data)}`) !== fingerprint) {
          return yield* Effect.fail(
            new LocalOperationError('working tree changed during capture; retry after writes stop'),
          );
        }
      }
      if (!(yield* original.run(['ls-files', '--others', '--exclude-standard', '-z'])).equals(untrackedBefore)) {
        return yield* Effect.fail(new LocalOperationError('untracked file selection changed during capture'));
      }
    }
    const indexAfter = yield* indexDigest(indexFile);
    if (
      indexAfter !== capturedIndex ||
      !(yield* original.run(['ls-files', '--stage', '-z'])).equals(indexBefore) ||
      (yield* decodeGit(yield* original.run(['rev-parse', '--verify', 'HEAD']))).trim() !== originalHead
    )
      return yield* Effect.fail(new LocalOperationError('Git index or HEAD changed during capture'));
  }

  return { requestedBase, requestedHead, base, head, capturedIndex, ignoredUntracked };
});

const writeCaptureFile = Effect.fnUntraced(function* (destination: string, data: Buffer, flag: 'wx' | 'w') {
  // Let each filesystem mutation settle before cancellation can remove the capture.
  yield* Effect.uninterruptible(fileOperation(() => mkdir(dirname(destination), { recursive: true })));
  yield* Effect.uninterruptible(fileOperation(() => writeFile(destination, data, { flag })));
});

const exportSnapshot = Effect.fnUntraced(function* (git: GitCommand, revision: string, directory: string) {
  yield* Effect.uninterruptible(fileOperation(() => mkdir(directory, { recursive: true })));
  let writtenBytes = 0;
  const omittedPaths = new Set<string>();
  let inertSubmodules = 0;
  const links: { path: string; target: string }[] = [];
  for (const entry of yield* entries(yield* git.run(['ls-tree', '-r', '-z', revision]), false)) {
    if (entry.mode === '160000') {
      inertSubmodules += 1;
      continue;
    }
    const size = Number((yield* decodeGit(yield* git.run(['cat-file', '-s', entry.oid]))).trim());
    if (!Number.isSafeInteger(size) || size > MAX_CAPTURED_SOURCE_BYTES) {
      omittedPaths.add(entry.path);
      continue;
    }
    const data = yield* git.run(['cat-file', 'blob', entry.oid]);
    writtenBytes += data.length;
    if (writtenBytes > MAX_TOTAL_BYTES)
      return yield* Effect.fail(new LocalOperationError('captured source exceeded its total byte limit'));
    if (entry.mode === '120000') {
      links.push({ path: entry.path, target: yield* decodeGit(data) });
      continue;
    }
    yield* writeCaptureFile(join(directory, entry.path), data, 'wx');
  }
  return { omittedPaths, inertSubmodules, links };
});

function bundleCommands(git: GitCommand): BundleGit {
  let bundleBytes = 0;
  return {
    run: (args) => git.run(args),
    write: Effect.fnUntraced(function* (args, destination) {
      const data = yield* git.run(args);
      bundleBytes += data.length;
      if (bundleBytes > MAX_TOTAL_BYTES)
        return yield* Effect.fail(new LocalOperationError('bundle exceeded its total byte limit'));
      yield* writeCaptureFile(destination, data, 'w');
    }),
  };
}

export class GitRevisionSource implements RevisionSource {
  private readonly options: CaptureRequest;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly output: string;
  constructor(options: CaptureRequest, environment: NodeJS.ProcessEnv) {
    this.options = { ...options, target: { ...options.target } };
    this.environment = { PATH: environment.PATH, SystemRoot: environment.SystemRoot ?? environment.SYSTEMROOT };
    this.output = options.outputDirectory;
  }
  /** Promise boundary for callers of the shared RevisionSource interface. */
  async capture(signal: AbortSignal): Promise<CapturedRevision> {
    signal.throwIfAborted();
    try {
      return await Effect.runPromise(this.captureEffect(), { signal });
    } catch (error) {
      signal.throwIfAborted();
      throw error;
    }
  }

  /** Capture without repository hooks or filters, rejecting mixed snapshots. */
  captureEffect(): Effect.Effect<CapturedRevision, Error> {
    const { options, output } = this;
    return Effect.gen({ self: this }, function* () {
      if (options.target.kind === 'worktree' && options.target.mode === 'staged' && options.target.untracked) {
        return yield* Effect.fail(
          new LocalOperationError('untracked files cannot be included in a staged-only capture'),
        );
      }
      const root = yield* repositoryRootEffect(options.repository, this.environment);
      const command = yield* executable('git', this.environment.PATH ?? '', root);
      const env = gitEnvironment(command, this.environment);
      const original = new GitCommand(command, root, env);
      const originalHead = (yield* decodeGit(yield* original.run(['rev-parse', '--verify', 'HEAD']))).trim();
      const refs = decode
        .decode(yield* original.run(['for-each-ref', '--format=%(objectname) %(refname)']))
        .trim()
        .split('\n')
        .filter(Boolean);
      if (refs.length > MAX_FILES || refs.some((ref) => !/^[0-9a-f]{40,64} refs\/[^\s]+$/u.test(ref))) {
        return yield* Effect.fail(new LocalOperationError('unsupported or excessive Git refs'));
      }
      const objects = yield* gitPath(yield* original.run(['rev-parse', '--git-path', 'objects']));
      const objectPath = yield* fileOperation(() => realpath(resolve(root, objects)));
      if (/[\r\n]/u.test(objectPath))
        return yield* Effect.fail(new LocalOperationError('unsupported object-directory path'));
      let ownsOutput = false;
      return yield* Effect.acquireUseRelease(
        fileOperation(() => mkdtemp(join(tmpdir(), 'redline-git-'))),
        (scratch) =>
          Effect.gen(function* () {
            if (!isAbsolute(output))
              return yield* Effect.fail(new LocalOperationError('capture output must be an absolute path'));
            const outputParent = yield* fileOperation(() => realpath(dirname(output)));
            if (inside(root, join(outputParent, basename(output)))) {
              return yield* Effect.fail(
                new LocalOperationError('capture output must be outside the reviewed repository'),
              );
            }
            // Record ownership before interruption can trigger cleanup.
            yield* fileOperation(() => mkdir(output, { mode: 0o700 })).pipe(
              Effect.mapError(
                () =>
                  new LocalOperationError('capture output must not already exist and must have an accessible parent'),
              ),
              Effect.tap(() =>
                Effect.sync(() => {
                  ownsOutput = true;
                }),
              ),
              Effect.uninterruptible,
            );
            const git = new GitCommand(command, scratch, env);
            const format = (yield* decodeGit(yield* original.run(['rev-parse', '--show-object-format']))).trim();
            if (format !== 'sha1' && format !== 'sha256')
              return yield* Effect.fail(new LocalOperationError('unsupported Git object format'));
            yield* git.run(['init', '--quiet', `--object-format=${format}`, '--template=']);
            yield* git.run(['config', 'core.abbrev', format === 'sha1' ? '40' : '64']);
            const shallow = yield* shallowBoundary(original, root, format === 'sha1' ? 40 : 64);
            if (shallow !== undefined)
              yield* Effect.uninterruptible(
                fileOperation(() => writeFile(join(scratch, '.git/shallow'), shallow, { flag: 'wx', mode: 0o600 })),
              );
            yield* Effect.uninterruptible(
              fileOperation(() => writeFile(join(scratch, '.git/objects/info/alternates'), `${objectPath}\n`)),
            );
            if (refs.length > 0)
              yield* git.run(
                ['update-ref', '--stdin'],
                Buffer.from(
                  refs
                    .map((ref) => {
                      const [oid, name] = ref.split(' ');
                      return `update ${name} ${oid}\n`;
                    })
                    .join(''),
                ),
              );
            yield* git.run(['update-ref', '--no-deref', 'HEAD', originalHead]);
            const { requestedBase, requestedHead, base, head, capturedIndex, ignoredUntracked } =
              yield* selectRevisions(options, root, original, originalHead, git);
            // Bundle classification must not inherit attributes from the captured working index.
            yield* git.run(['read-tree', '--empty']);
            const bundleDirectory = join(output, 'bundle');
            const sourceDirectory = join(output, 'source');
            const { omittedPaths, inertSubmodules, links } = yield* exportSnapshot(git, head, sourceDirectory);
            const files = yield* buildBundle(
              {
                base,
                head,
                output: bundleDirectory,
                eligibilityPolicyFile: null,
                policyBase: options.target.kind === 'worktree' ? requestedBase : base,
              },
              bundleCommands(git),
            );
            const currentShallow = yield* shallowBoundary(original, root, format === 'sha1' ? 40 : 64);
            if (
              shallow === undefined
                ? currentShallow !== undefined
                : currentShallow === undefined || !shallow.equals(currentShallow)
            ) {
              return yield* Effect.fail(new LocalOperationError('Git shallow boundary changed during capture'));
            }
            const common = yield* gitPath(yield* original.run(['rev-parse', '--git-common-dir']));
            const commonDirectory = yield* fileOperation(() => realpath(resolve(root, common)));
            const repositoryIdentity = `local/${digest(Buffer.from(commonDirectory))}`;
            const omittedRequiredSourceFiles = files.filter(
              (file) => file.reviewed && file.newPath !== null && omittedPaths.has(file.newPath),
            ).length;
            const coverage = {
              excludedUntrackedFiles: ignoredUntracked.length,
              omittedSourceFiles: omittedPaths.size,
              omittedRequiredSourceFiles,
              omittedContextSourceFiles: omittedPaths.size - omittedRequiredSourceFiles,
              inertSymlinks: links.length,
              inertSubmodules,
            };
            yield* Effect.uninterruptible(
              fileOperation(() =>
                writeFile(
                  join(output, 'capture.json'),
                  `${JSON.stringify(
                    {
                      version: 2,
                      vcs: 'git',
                      repositoryIdentity,
                      requestedBase,
                      requestedHead,
                      base,
                      head,
                      target: options.target,
                      ...(capturedIndex === undefined ? {} : { indexDigest: capturedIndex }),
                      excludedUntracked: ignoredUntracked,
                      symlinks: links,
                      coverage,
                    },
                    null,
                    2,
                  )}\n`,
                ),
              ),
            );
            return {
              reviewDirectory: bundleDirectory,
              sourceDirectory,
              repositoryDirectory: root,
              coverage,
              contextSnapshot: {
                repository: repositoryIdentity,
                base,
                head,
              },
              dispose: () => rm(scratch, { recursive: true, force: true }),
            };
          }),
        (scratch, exit) => {
          if (Exit.isSuccess(exit)) return Effect.void;
          const remove = (path: string) => fileOperation(() => rm(path, { recursive: true, force: true }));
          return remove(scratch).pipe(Effect.onExit(() => (ownsOutput ? remove(output) : Effect.void)));
        },
      );
    }).pipe(
      Effect.catchDefect((error) =>
        Effect.fail(error instanceof Error ? error : new LocalOperationError('Git capture failed')),
      ),
    );
  }
}
