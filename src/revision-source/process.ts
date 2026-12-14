/** Bounded Git processes with explicit executable paths and no shell. */
import { constants } from 'node:fs';
import { access, lstat, realpath } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { Effect, Exit } from 'effect';
import { execa, type Subprocess } from 'execa';

export class LocalOperationError extends Error {}

export function gitEnvironment(command: string, host: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    PATH: dirname(command),
    SystemRoot: host.SystemRoot ?? host.SYSTEMROOT ?? process.env.SystemRoot ?? process.env.SYSTEMROOT,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  };
}

export function inside(root: string, path: string): boolean {
  const value = relative(root, path);
  return value === '' || (value !== '..' && !value.startsWith('..' + sep) && !isAbsolute(value));
}

function operationError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Git operation failed');
}

function canonicalPath(path: string): Effect.Effect<string, Error> {
  return Effect.tryPromise({ try: () => realpath(path), catch: operationError });
}

/** Find the worktree boundary without executing a repository-selected binary. */
function repositoryBoundaryEffect(directory: string): Effect.Effect<string, LocalOperationError> {
  return Effect.gen(function* () {
    let current = directory;
    while (true) {
      if (yield* Effect.isSuccess(Effect.tryPromise(() => lstat(join(current, '.git'))))) return current;
      const parent = dirname(current);
      if (parent === current)
        return yield* Effect.fail(new LocalOperationError('a non-bare Git working tree is required'));
      current = parent;
    }
  });
}

export function executable(name: string, path: string, repository: string): Effect.Effect<string, LocalOperationError> {
  return Effect.gen(function* () {
    const filename = process.platform === 'win32' ? `${name}.exe` : name;
    for (const directory of path.split(delimiter)) {
      if (!isAbsolute(directory) || inside(repository, directory)) continue;
      const canonicalDirectory = yield* Effect.orElseSucceed(canonicalPath(directory), () => undefined);
      if (canonicalDirectory === undefined || inside(repository, canonicalDirectory)) continue;
      const candidate = yield* Effect.orElseSucceed(canonicalPath(join(directory, filename)), () => undefined);
      if (candidate === undefined || inside(repository, candidate)) continue;
      if (yield* Effect.isSuccess(Effect.tryPromise(() => access(candidate, constants.X_OK)))) return candidate;
    }
    return yield* Effect.fail(
      new LocalOperationError(`trusted ${name} executable not found outside the reviewed repository`),
    );
  });
}

/** Resolve the same canonical worktree root for configuration exclusions and capture. */
export function repositoryRootEffect(directory: string, environment: NodeJS.ProcessEnv): Effect.Effect<string, Error> {
  return Effect.gen(function* () {
    const canonical = yield* canonicalPath(directory);
    const boundary = yield* repositoryBoundaryEffect(canonical);
    const command = yield* executable('git', environment.PATH ?? '', boundary);
    const bytes = yield* runGitEffect(command, canonical, gitEnvironment(command, environment), [
      'rev-parse',
      '--show-toplevel',
    ]);
    const raw = yield* Effect.try({
      try: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      catch: operationError,
    });
    if (!raw.endsWith('\n')) return yield* Effect.fail(new LocalOperationError('Git returned an unterminated path'));
    const ending = process.platform === 'win32' && raw.endsWith('\r\n') ? 2 : 1;
    const root = yield* canonicalPath(raw.slice(0, -ending));
    if (inside(root, command))
      return yield* Effect.fail(new LocalOperationError('Git executable is inside the reviewed repository'));
    return root;
  });
}

/** Terminate the owned Unix process group or Windows descendants, falling back to the direct child. */
function kill(child: Pick<Subprocess, 'pid' | 'kill'>): void {
  try {
    if (process.platform !== 'win32' && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    else if (child.pid !== undefined) {
      const taskkill = execa(
        join(process.env.SystemRoot ?? process.env.SYSTEMROOT ?? '', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        {
          stdio: 'ignore',
          windowsHide: true,
          reject: false,
          buffer: false,
          preferLocal: false,
          shell: false,
          verbose: 'none',
        },
      );
      void taskkill.then((result) => {
        if (result.failed) child.kill('SIGKILL');
      });
    } else child.kill('SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function launchGit(command: string, cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]) {
  return Effect.try({
    try: () => {
      const child = execa(
        command,
        [
          '-c',
          'core.hooksPath=/dev/null',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.untrackedCache=false',
          '-c',
          'diff.external=',
          '-c',
          'core.attributesFile=/dev/null',
          '-c',
          'core.pager=cat',
          ...args,
        ],
        {
          reject: false,
          buffer: false,
          extendEnv: false,
          preferLocal: false,
          shell: false,
          verbose: 'none',
          cwd,
          env,
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: process.platform !== 'win32',
        },
      );
      return { child, timer: setTimeout(() => kill(child), 30_000) };
    },
    catch: operationError,
  });
}

/** Return raw Git bytes. Cancellation, deadline, or overflow kills the owned process tree. */
function runGitEffect(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  args: readonly string[],
  input?: Buffer,
  extra: NodeJS.ProcessEnv = {},
): Effect.Effect<Buffer, Error> {
  return Effect.gen(function* () {
    let bytes = 0;
    let overflow = false;
    const chunks: Buffer[] = [];
    const result = yield* Effect.acquireUseRelease(
      launchGit(command, cwd, { ...env, ...extra }, args),
      ({ child }) =>
        Effect.tryPromise({
          try: () => {
            child.stdout.on('data', (chunk: Buffer) => {
              if (overflow) return;
              bytes += chunk.length;
              if (bytes > 16 * 1024 * 1024) {
                overflow = true;
                kill(child);
              } else chunks.push(chunk);
            });
            // Diagnostics are deliberately discarded: Git can echo paths and environment data.
            child.stderr.on('data', () => undefined);
            child.stdin.on('error', () => undefined);
            child.stdin.end(input);
            return child;
          },
          catch: operationError,
        }),
      ({ child, timer }, exit) =>
        Effect.gen(function* () {
          clearTimeout(timer);
          if (Exit.isFailure(exit)) {
            kill(child);
            yield* Effect.ignore(Effect.tryPromise(() => child));
          }
        }),
    );
    if (result.failed && result.exitCode === undefined && result.signal === undefined)
      return yield* Effect.fail(new Error('Git launch failed'));
    if (overflow) return yield* Effect.fail(new LocalOperationError('Git capture exceeded its byte limit'));
    if (result.exitCode !== 0)
      return yield* Effect.fail(
        new LocalOperationError(
          `Git ${args[0] ?? 'operation'} failed (invalid revision, unsupported state, or capture timeout)`,
        ),
      );
    return Buffer.concat(chunks);
  });
}

export class GitCommand {
  private readonly command: string;
  private readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(command: string, cwd: string, env: NodeJS.ProcessEnv) {
    this.command = command;
    this.cwd = cwd;
    this.env = env;
  }

  run(args: readonly string[], input?: Buffer, extra?: NodeJS.ProcessEnv): Effect.Effect<Buffer, Error> {
    return runGitEffect(this.command, this.cwd, this.env, args, input, extra);
  }
}
