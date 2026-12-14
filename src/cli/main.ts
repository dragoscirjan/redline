import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { Command, CommanderError } from 'commander';
import { Cause, Clock, Effect, Exit, Schema } from 'effect';
import { createLocalReviewLayer } from '../application/composition.ts';
import {
  ConfigurationFailure,
  loadConfiguration,
  MissingConfigurationFile,
  type ReviewConfiguration,
} from '../application/configuration.ts';
import {
  ReviewApplication,
  type ReviewProgressObserver,
  type ReviewRequest,
  type ReviewResult,
} from '../application/review.ts';
import { applicationStatus } from '../application/status.ts';
import { ToolAllowance } from '../mcp/contracts.ts';
import { formatCliReview, formatLocalExecutionWarning } from '../reporter/cli/format.ts';
import { createCliProgress } from '../reporter/cli/progress.ts';
import { terminalText } from '../reporter/text.ts';
import { inside, repositoryRootEffect } from '../revision-source/process.ts';
import { withCancellation } from './cancellation.ts';
import { addConfigurationCommands } from './config.ts';

const packageVersion = Effect.tryPromise((signal) =>
  readFile(new URL('../../package.json', import.meta.url), { encoding: 'utf8', signal }),
).pipe(
  Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({ version: Schema.String })))),
  Effect.map((metadata) => metadata.version),
);

interface Options {
  repository: string;
  base: string;
  config?: string;
  output?: string;
  head?: string;
  comparison?: string;
  worktree?: string;
  untracked?: boolean;
  verbose?: boolean;
  progress?: boolean;
}
class ReviewArgumentFailure extends Error {
  readonly code: string;
  readonly field: string;
  constructor(code: string, field: string) {
    super(code);
    this.code = code;
    this.field = field;
  }
}
function preflightMessage(error: unknown): string {
  if (error instanceof MissingConfigurationFile)
    return 'redline: config-file-not-found\n  stage: configuration\n  field: configuration.path\n  configuration file not found; run redline init to create ~/.config/redline/redline.json or pass --config <absolute-path>\n';
  if (error instanceof ReviewArgumentFailure)
    return `redline: ${error.code}\n  stage: arguments\n  field: ${error.field}\n  run redline review --help for valid target combinations\n`;
  if (error instanceof ConfigurationFailure) {
    const lines = [`redline: ${error.code}`, '  stage: configuration', `  field: ${error.field}`];
    if (error.code === 'config-token-budget-conflict') lines.push('  related field: run.maxOutputTokens');
    if (error.range !== undefined) {
      lines.push(`  allowed: ${error.range.minimum}..${error.range.maximum}`, '  expected: integer');
      if (error.range.configured !== undefined) lines.push(`  configured: ${error.range.configured}`);
    }
    return lines.join('\n') + '\n';
  }
  return 'redline: preflight-failed; run redline review --help\n';
}
function reviewHome(environment: NodeJS.ProcessEnv): Effect.Effect<string, ReviewArgumentFailure> {
  const home = process.platform === 'win32' ? environment.USERPROFILE : environment.HOME;
  return typeof home === 'string' && isAbsolute(home)
    ? Effect.succeed(home)
    : Effect.fail(new ReviewArgumentFailure('argument-home-unavailable', '--output'));
}

const prepareDefaultOutput = Effect.fnUntraced(function* (
  output: string,
  repository: string,
  environment: NodeJS.ProcessEnv,
) {
  const root = yield* repositoryRootEffect(repository, environment);
  const home = yield* reviewHome(environment);
  const outsideRepository = (path: string) =>
    Effect.tryPromise(() => realpath(path)).pipe(
      Effect.filterOrFail(
        (resolved) => !inside(root, resolved),
        () => new Error('Default output must be outside the reviewed repository'),
      ),
    );
  let directory = yield* outsideRepository(home);
  for (const component of ['.local', 'state', 'redline', 'reviews']) {
    const next = join(directory, component);
    yield* Effect.tryPromise(() => mkdir(next, { recursive: true, mode: 0o700 }));
    directory = yield* outsideRepository(next);
  }
  return join(directory, basename(output));
});

const reviewRequest = Effect.fnUntraced(function* (options: Options, environment: NodeJS.ProcessEnv) {
  if (!isAbsolute(options.repository))
    return yield* Effect.fail(new ReviewArgumentFailure('argument-absolute-path-required', '--repository'));
  const output =
    options.output ??
    join(
      yield* reviewHome(environment),
      '.local/state/redline/reviews',
      `review-${new Date(yield* Clock.currentTimeMillis).toISOString().replace(/[-:.]/g, '')}-${randomUUID()}`,
    );
  if (!isAbsolute(output))
    return yield* Effect.fail(new ReviewArgumentFailure('argument-absolute-path-required', '--output'));
  if (options.worktree !== undefined) {
    const mode = options.worktree;
    if (mode !== 'staged' && mode !== 'unstaged' && mode !== 'all')
      return yield* Effect.fail(new ReviewArgumentFailure('argument-invalid-value', '--worktree'));
    if (options.head !== undefined || options.comparison !== undefined)
      return yield* Effect.fail(new ReviewArgumentFailure('argument-conflict', '--worktree'));
    if (mode === 'staged' && options.untracked)
      return yield* Effect.fail(new ReviewArgumentFailure('argument-conflict', '--untracked'));
    return {
      repository: options.repository,
      base: options.base,
      target: { kind: 'worktree', mode, untracked: options.untracked === true },
      outputDirectory: output,
    } as const;
  }
  if (options.head === undefined) return yield* Effect.fail(new ReviewArgumentFailure('argument-required', '--head'));
  if (options.untracked) return yield* Effect.fail(new ReviewArgumentFailure('argument-conflict', '--untracked'));
  if (options.comparison !== 'direct' && options.comparison !== 'merge-base')
    return yield* Effect.fail(new ReviewArgumentFailure('argument-invalid-value', '--comparison'));
  return {
    repository: options.repository,
    base: options.base,
    target: {
      kind: 'revision',
      head: options.head,
      comparison: options.comparison,
    },
    outputDirectory: output,
  } as const;
});

function printReview(
  result: ReviewResult,
  configuration: ReviewConfiguration,
  color: boolean,
  verbose: boolean,
): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    const redaction = new ToolAllowance();
    redaction.register(configuration.selectedCredentials);
    const redactedDirectory = redaction.redact(result.outputDirectory);
    const redactedDigest = redaction.redact(result.provenanceSha256);
    const directory = typeof redactedDirectory === 'string' ? redactedDirectory : undefined;
    const provenanceSha256 = typeof redactedDigest === 'string' ? redactedDigest : undefined;
    if (result.projection !== undefined)
      process.stdout.write(
        yield* formatCliReview(result.projection, {
          isTTY: process.stdout.isTTY === true,
          color,
          columns: process.stdout.columns,
          verbose,
          ...(directory === undefined
            ? {}
            : {
                artifacts: {
                  directory,
                  ...(provenanceSha256 === undefined ? {} : { provenanceSha256 }),
                },
              }),
        }),
      );
    else {
      // No completed projection means report files may be absent. Do not invent report links.
      process.stdout.write(
        'Review ' + result.status + '. Artifacts: ' + terminalText(JSON.stringify(directory) ?? 'unavailable') + '\n',
      );
      if (provenanceSha256 !== undefined) process.stdout.write('Provenance SHA-256: ' + provenanceSha256 + '\n');
    }
  });
}

function runReview(
  options: Options,
  request: ReviewRequest,
  configuration: ReviewConfiguration,
  environment: NodeJS.ProcessEnv,
): Effect.Effect<number> {
  const color = environment.NO_COLOR === undefined && environment.TERM !== 'dumb';
  const execute = Effect.fnUntraced(function* (progress?: ReviewProgressObserver) {
    const target =
      options.output === undefined && request.outputDirectory !== undefined
        ? {
            ...request,
            outputDirectory: yield* prepareDefaultOutput(request.outputDirectory, request.repository, environment),
          }
        : request;
    return yield* ReviewApplication.use((application) => application.review(target)).pipe(
      Effect.provide(createLocalReviewLayer(configuration, target, environment, progress)),
    );
  });
  return Effect.gen(function* () {
    process.stderr.write(
      formatLocalExecutionWarning({ isTTY: process.stderr.isTTY === true, color, columns: process.stderr.columns }),
    );
    const result = yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        options.progress === true
          ? createCliProgress(
              {
                isTTY: process.stderr.isTTY === true && environment.TERM !== 'dumb',
                color,
                get columns() {
                  return process.stderr.columns;
                },
                stream: process.stderr,
              },
              configuration.selectedCredentials,
            )
          : undefined,
      ),
      (progress) => withCancellation(execute(progress?.event)),
      (progress, exit) =>
        Effect.sync(() =>
          progress?.finish(
            Exit.isSuccess(exit)
              ? (exit.value?.status ?? 'cancelled')
              : Exit.hasInterrupts(exit)
                ? 'cancelled'
                : 'failed',
          ),
        ),
    );
    if (!result) {
      process.stderr.write('redline: review cancelled\n');
      return 130;
    }
    yield* printReview(result, configuration, color, options.verbose === true);
    return result.status === 'completed' ? 0 : result.status === 'cancelled' ? 130 : 1;
  }).pipe(
    Effect.catchCause(() =>
      Effect.sync(() => {
        process.stderr.write('redline: review failed; retained artifacts are not erased\n');
        return 1;
      }),
    ),
  );
}

function review(options: Options, environment: NodeJS.ProcessEnv): Effect.Effect<number> {
  return Effect.gen(function* () {
    const request = yield* reviewRequest(options, environment);
    const configuration = yield* loadConfiguration({
      ...(options.config === undefined ? {} : { path: options.config }),
      repository: options.repository,
      environment,
    });
    return yield* runReview(options, request, configuration, environment);
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(preflightMessage(error));
        return 2;
      }),
    ),
  );
}

function parseCommand(args: readonly string[], environment: NodeJS.ProcessEnv, version: string): Effect.Effect<number> {
  let action: Effect.Effect<number> = Effect.succeed(0);
  const select = (effect: Effect.Effect<number>) => {
    action = effect;
  };
  const command = new Command()
    .name('redline')
    .description('Bounded direct-runtime local Git reviews. RPC and publication are unavailable.')
    .version(version)
    .exitOverride()
    .configureOutput({
      outputError: (_message, write) => write('redline: invalid command or option; run redline --help\n'),
    });
  addConfigurationCommands(command, environment, select);
  command
    .command('status')
    .description('Show implemented and unavailable capabilities')
    .option('--json', 'Print machine-readable status')
    .action((options: { json?: boolean }) => {
      select(
        Effect.sync(() => {
          process.stdout.write(
            options.json === true
              ? JSON.stringify(applicationStatus(version)) + '\n'
              : 'Redline Initiative 4.0: local review\nGit capture, OpenAI SDK conversations, configured MCP tools and validated review artifacts are implemented.\nRPC and publication are not implemented. Local execution is unsandboxed. Docker delivery is a local-review candidate.\n',
          );
          return 0;
        }),
      );
    });
  command
    .command('review')
    .description('Review immutable Git changes using explicit trusted local configuration')
    .requiredOption('--repository <absolute-path>', 'Repository to capture')
    .requiredOption('--base <revision>', 'Base revision')
    .option(
      '--config <absolute-path>',
      'One trusted file outside the reviewed repository; defaults to ~/.config/redline/redline.json. Repeated --config selects the last path, never merges',
    )
    .option(
      '--output <absolute-path>',
      'New output directory outside the reviewed repository; defaults to ~/.local/state/redline/reviews/review-<timestamp>-<unique-id>, with missing parents created',
    )
    .option('--head <revision>', 'Committed head revision')
    .option(
      '--comparison <direct|merge-base>',
      'direct compares base/head trees; merge-base compares their common ancestor to head. Required with --head, no default; incompatible with --worktree',
    )
    .option(
      '--worktree <staged|unstaged|all>',
      'staged snapshots the index; unstaged compares working-tree changes against the index; all combines staged and unstaged changes. No default; incompatible with --head/--comparison',
    )
    .option('--untracked', 'Include eligible untracked files with unstaged or all only; off by default')
    .option('--verbose', 'Include per-file inventories, diagnostics and full model context in the final report')
    .option('--progress', 'Show live progress on stderr; plain event lines outside interactive terminals')
    .action((options: Options) => select(review(options, environment)));
  command
    .command('rpc')
    .description('Unavailable')
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() =>
      select(
        Effect.sync(() => {
          process.stderr.write('redline: rpc execution is not implemented\n');
          return 2;
        }),
      ),
    );
  command.action(() => {
    command.outputHelp();
  });
  command.parse([...args], { from: 'user' });
  return action;
}

export function cli(args: readonly string[], environment: NodeJS.ProcessEnv): Effect.Effect<number> {
  const failed = Effect.sync(() => {
    process.stderr.write('redline: command failed\n');
    return 1;
  });
  return Effect.gen(function* () {
    const version = yield* packageVersion;
    const action = yield* Effect.try(() => parseCommand(args, environment, version));
    return yield* action;
  }).pipe(
    Effect.catch((error) =>
      Cause.isUnknownError(error) && error.cause instanceof CommanderError
        ? Effect.succeed(error.cause.exitCode === 0 ? 0 : 2)
        : failed,
    ),
    Effect.catchDefect(() => failed),
  );
}

export function main(
  args: readonly string[] = process.argv.slice(2),
  environment: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  return Effect.runPromise(cli(args, environment));
}
