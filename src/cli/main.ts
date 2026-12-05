import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Command, CommanderError } from 'commander';
import { Effect } from 'effect';
import { createLocalReviewLayer } from '../application/composition.ts';
import { loadConfiguration, MissingConfigurationFile } from '../application/configuration.ts';
import { ReviewApplication, type ReviewRequest } from '../application/review.ts';
import { applicationStatus } from '../application/status.ts';
import { ToolAllowance } from '../mcp/contracts.ts';
import { formatCliReview, formatLocalExecutionWarning } from '../reporter/cli/format.ts';
import { createCliProgress } from '../reporter/cli/progress.ts';
import { terminalText } from '../reporter/text.ts';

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
  output: string;
  head?: string;
  comparison?: string;
  worktree?: string;
  untracked?: boolean;
  verbose?: boolean;
  progress?: boolean;
}
function reviewRequest(options: Options): ReviewRequest {
  if (![options.repository, options.output].every(isAbsolute)) throw new Error('Invalid absolute paths');
  if (options.worktree !== undefined) {
    const mode = ['staged', 'unstaged', 'all'].find((mode) => mode === options.worktree);
    if (
      mode === undefined ||
      options.head !== undefined ||
      options.comparison !== undefined ||
      (mode === 'staged' && options.untracked)
    )
      throw new Error('Invalid worktree target');
    return {
      repository: options.repository,
      base: options.base,
      target: { kind: 'worktree', mode: mode as 'staged' | 'unstaged' | 'all', untracked: options.untracked === true },
      outputDirectory: options.output,
    };
  }
  if (options.head === undefined || options.untracked || !['direct', 'merge-base'].includes(options.comparison ?? ''))
    throw new Error('Invalid revision target');
  return {
    repository: options.repository,
    base: options.base,
    target: {
      kind: 'revision',
      head: options.head,
      comparison: options.comparison === 'direct' ? 'direct' : 'merge-base',
    },
    outputDirectory: options.output,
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
        'Trusted configuration outside the reviewed repository; defaults to ~/.config/redline/redline.json',
      )
      .requiredOption('--output <absolute-path>', 'New output directory outside the reviewed repository')
      .option('--head <revision>', 'Committed head revision')
      .option('--comparison <direct|merge-base>', 'Committed comparison mode')
      .option('--worktree <staged|unstaged|all>', 'Working-tree snapshot mode')
      .option('--untracked', 'Include eligible untracked files')
      .option('--verbose', 'Include per-file inventories, diagnostics and full model context in the final report')
      .option('--progress', 'Show live progress on stderr; plain event lines outside interactive terminals')
      .action(async (options: Options) => {
        let request: ReviewRequest;
        let configuration;
        try {
          request = reviewRequest(options);
          configuration = await Effect.runPromise(
            loadConfiguration({
              ...(options.config === undefined ? {} : { path: options.config }),
              repository: options.repository,
              environment,
            }),
          );
        } catch (error) {
          process.stderr.write(
            error instanceof MissingConfigurationFile
              ? 'redline: configuration file not found; create ~/.config/redline/redline.json or pass --config <absolute-path>\n'
              : 'redline: invalid review arguments or trusted configuration; run redline review --help\n',
          );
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
