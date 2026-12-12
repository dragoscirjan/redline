import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { Command, CommanderError } from 'commander';
import { Effect } from 'effect';
import { createLocalReviewLayer } from '../application/composition.ts';
import { ConfigurationFailure, loadConfiguration, MissingConfigurationFile } from '../application/configuration.ts';
import { ReviewApplication, type ReviewRequest } from '../application/review.ts';
import { applicationStatus } from '../application/status.ts';
import { ToolAllowance } from '../mcp/contracts.ts';
import { formatCliReview, formatLocalExecutionWarning } from '../reporter/cli/format.ts';
import { createCliProgress } from '../reporter/cli/progress.ts';
import { terminalText } from '../reporter/text.ts';
import { inside, repositoryRoot } from '../revision-source/process.ts';
import { addConfigurationCommands } from './config.ts';

async function packageVersion(): Promise<string> {
  const metadata: unknown = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  if (
    metadata === null ||
    typeof metadata !== 'object' ||
    !('version' in metadata) ||
    typeof metadata.version !== 'string'
  )
    throw new Error('Invalid package metadata');
  return metadata.version;
}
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
function reviewHome(environment: NodeJS.ProcessEnv): string {
  const home = process.platform === 'win32' ? environment.USERPROFILE : environment.HOME;
  if (typeof home !== 'string' || !isAbsolute(home))
    throw new ReviewArgumentFailure('argument-home-unavailable', '--output');
  return home;
}
async function prepareDefaultOutput(
  output: string,
  repository: string,
  environment: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string> {
  const root = await repositoryRoot(repository, environment, signal);
  let directory = await realpath(reviewHome(environment));
  if (inside(root, directory)) throw new Error('Default output must be outside the reviewed repository');
  for (const component of ['.local', 'state', 'redline', 'reviews']) {
    signal.throwIfAborted();
    const next = join(directory, component);
    await mkdir(next, { recursive: true, mode: 0o700 });
    directory = await realpath(next);
    if (inside(root, directory)) throw new Error('Default output must be outside the reviewed repository');
  }
  return join(directory, basename(output));
}
function reviewRequest(options: Options, environment: NodeJS.ProcessEnv): ReviewRequest {
  if (!isAbsolute(options.repository))
    throw new ReviewArgumentFailure('argument-absolute-path-required', '--repository');
  const output =
    options.output ??
    join(
      reviewHome(environment),
      '.local/state/redline/reviews',
      `review-${new Date().toISOString().replace(/[-:.]/g, '')}-${randomUUID()}`,
    );
  if (!isAbsolute(output)) throw new ReviewArgumentFailure('argument-absolute-path-required', '--output');
  if (options.worktree !== undefined) {
    const mode = ['staged', 'unstaged', 'all'].find((mode) => mode === options.worktree);
    if (mode === undefined) throw new ReviewArgumentFailure('argument-invalid-value', '--worktree');
    if (options.head !== undefined || options.comparison !== undefined)
      throw new ReviewArgumentFailure('argument-conflict', '--worktree');
    if (mode === 'staged' && options.untracked) throw new ReviewArgumentFailure('argument-conflict', '--untracked');
    return {
      repository: options.repository,
      base: options.base,
      target: { kind: 'worktree', mode: mode as 'staged' | 'unstaged' | 'all', untracked: options.untracked === true },
      outputDirectory: output,
    };
  }
  if (options.head === undefined) throw new ReviewArgumentFailure('argument-required', '--head');
  if (options.untracked) throw new ReviewArgumentFailure('argument-conflict', '--untracked');
  if (!['direct', 'merge-base'].includes(options.comparison ?? ''))
    throw new ReviewArgumentFailure('argument-invalid-value', '--comparison');
  return {
    repository: options.repository,
    base: options.base,
    target: {
      kind: 'revision',
      head: options.head,
      comparison: options.comparison === 'direct' ? 'direct' : 'merge-base',
    },
    outputDirectory: output,
  };
}
export async function main(
  args: readonly string[] = process.argv.slice(2),
  environment: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  let exitCode = 0;
  try {
    const version = await packageVersion();
    const command = new Command()
      .name('redline')
      .description('Bounded direct-runtime local Git reviews. RPC and publication are unavailable.')
      .version(version)
      .exitOverride()
      .configureOutput({
        outputError: (_message, write) => write('redline: invalid command or option; run redline --help\n'),
      });
    addConfigurationCommands(command, environment, (code) => {
      exitCode = code;
    });
    command
      .command('status')
      .description('Show implemented and unavailable capabilities')
      .option('--json', 'Print machine-readable status')
      .action((options: { json?: boolean }) => {
        process.stdout.write(
          options.json === true
            ? JSON.stringify(applicationStatus(version)) + '\n'
            : 'Redline Initiative 4.0: local review\nGit capture, OpenAI SDK conversations, configured MCP tools and validated review artifacts are implemented.\nRPC and publication are not implemented. Local execution is unsandboxed. Docker delivery is a local-review candidate.\n',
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
      .action(async (options: Options) => {
        let request: ReviewRequest;
        let configuration;
        try {
          request = reviewRequest(options, environment);
          const loaded = await Effect.runPromise(
            loadConfiguration({
              ...(options.config === undefined ? {} : { path: options.config }),
              repository: options.repository,
              environment,
            }).pipe(
              Effect.map((configuration) => ({ ok: true as const, configuration })),
              Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
            ),
          );
          if (!loaded.ok) throw loaded.error;
          configuration = loaded.configuration;
        } catch (error) {
          process.stderr.write(preflightMessage(error));
          exitCode = 2;
          return;
        }
        const color = environment.NO_COLOR === undefined && environment.TERM !== 'dumb';
        process.stderr.write(
          formatLocalExecutionWarning({
            isTTY: process.stderr.isTTY === true,
            color,
            columns: process.stderr.columns,
          }),
        );
        const progress =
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
            : undefined;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
        try {
          if (options.output === undefined && request.outputDirectory !== undefined)
            request = {
              ...request,
              outputDirectory: await prepareDefaultOutput(
                request.outputDirectory,
                request.repository,
                environment,
                controller.signal,
              ),
            };
          const result = await Effect.runPromise(
            Effect.gen(function* () {
              const application = yield* ReviewApplication;
              return yield* application.review(request);
            }).pipe(Effect.provide(createLocalReviewLayer(configuration, request, environment, progress?.event))),
            { signal: controller.signal },
          );
          progress?.finish(result.status);
          const redaction = new ToolAllowance();
          redaction.register(configuration.selectedCredentials);
          const redactedDirectory = redaction.redact(result.outputDirectory);
          const redactedDigest = redaction.redact(result.provenanceSha256);
          const directory = typeof redactedDirectory === 'string' ? redactedDirectory : undefined;
          const provenanceSha256 = typeof redactedDigest === 'string' ? redactedDigest : undefined;
          if (result.projection !== undefined)
            process.stdout.write(
              formatCliReview(result.projection, {
                isTTY: process.stdout.isTTY === true,
                color,
                columns: process.stdout.columns,
                verbose: options.verbose === true,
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
              'Review ' +
                result.status +
                '. Artifacts: ' +
                terminalText(JSON.stringify(directory) ?? 'unavailable') +
                '\n',
            );
            if (provenanceSha256 !== undefined) process.stdout.write('Provenance SHA-256: ' + provenanceSha256 + '\n');
          }
          exitCode = result.status === 'completed' ? 0 : result.status === 'cancelled' ? 130 : 1;
        } catch {
          progress?.finish(controller.signal.aborted ? 'cancelled' : 'failed');
          exitCode = controller.signal.aborted ? 130 : 1;
          process.stderr.write(
            controller.signal.aborted
              ? 'redline: review cancelled\n'
              : 'redline: review failed; retained artifacts are not erased\n',
          );
        } finally {
          progress?.finish(controller.signal.aborted ? 'cancelled' : 'failed');
          process.removeListener('SIGINT', cancel);
          process.removeListener('SIGTERM', cancel);
        }
      });
    command
      .command('rpc')
      .description('Unavailable')
      .allowUnknownOption()
      .allowExcessArguments()
      .action(() => {
        process.stderr.write('redline: rpc execution is not implemented\n');
        exitCode = 2;
      });
    command.action(() => {
      command.outputHelp();
    });
    await command.parseAsync([...args], { from: 'user' });
    return exitCode;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode === 0 ? 0 : 2;
    process.stderr.write('redline: command failed\n');
    return 1;
  }
}
