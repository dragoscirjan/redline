import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { execa, execaSync } from 'execa';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reviewFixture } from './src/application/review.fixture.ts';
import { claims as warmupClaims } from './src/application/warmup.fixture.ts';
import { fixtureHttp } from './src/mcp/http.fixture.ts';
import { conversationLimits, conversationRequest } from './src/model-runtime/conversation.fixture.ts';
import { chatReply, responsesReply, wireFixture } from './src/model-runtime/drivers/openai/wire.fixture.ts';
import { fixtureBinding, fixtureRequest } from './src/model-runtime/model.fixture.ts';
import { finding } from './src/review/report.fixture.ts';

const project = fileURLToPath(new URL('./', import.meta.url));
const architectureModules = [
  'application/configuration',
  'application/budget',
  'application/warmup',
  'application/warmup-tools',
  'application/composition',
  'model-runtime/types',
  'model-runtime/contracts',
  'model-runtime/output',
  'model-runtime/bindings',
  'model-runtime/conversation',
  'model-runtime/conversation/contracts',
  'model-runtime/pi-durable',
  'model-runtime/drivers/openai',
  'model-runtime/drivers/openai/state',
  'model-runtime/drivers/openai/transport',
  'model-runtime/drivers/openai/schema',
  'model-runtime/drivers/anthropic',
  'model-runtime/drivers/gemini',
  'mcp/client',
  'mcp/tools',
  'mcp/contracts',
  'mcp/schema',
  'mcp/transports',
  'mcp/captured-source',
  'code-context/provider',
  'review/types',
  'review/engine',
  'review/report',
  'review/warmup-report',
  'review/warmup-artifact',
  'review/remediation',
  'review/synthesis',
  'review/writer',
  'review/policy',
  'review/diagnostics',
  'review/reuse',
  'reporter/cli/format',
  'reporter/cli/warmup',
  'reporter/file/format',
  'reporter/github/format',
  'publish/types',
  'publish/service',
  'publish/github',
  'publish/forgejo-gitea',
  'publish/gitlab',
  'publish/bitbucket-cloud',
  'publish/azure-devops',
  'rpc/service',
  'editor/client',
  'observability/service',
  'revision-source/jujutsu',
  'revision-source/mercurial',
] as const;
interface PackedPackage {
  readonly name: string;
  readonly version: string;
  readonly filename: string;
  readonly files: readonly { readonly path: string }[];
}

// Adapted from the archived npm helper; invoke npm without a platform shell shim.
function npmArguments(args: readonly string[]): string[] {
  const directory = dirname(process.execPath);
  const candidates = [
    join(directory, 'node_modules/npm/bin/npm-cli.js'),
    resolve(directory, '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  if (process.platform !== 'win32') {
    for (const path of (process.env.PATH ?? '').split(delimiter)) {
      const executable = join(path, 'npm');
      if (existsSync(executable)) candidates.push(realpathSync(executable));
    }
  }
  const cli = candidates.find((path) => existsSync(path) && path.endsWith('npm-cli.js'));
  if (cli === undefined) throw new Error('Node must include npm for installed-package checks');
  return [cli, ...args];
}

interface PackageMetadata {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
}

// Adapt the archived offline fixture rather than fetch dependencies during tests.
function productionDirectories(): readonly string[] {
  const manifest: PackageMetadata = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
  const pending = Object.keys(manifest.dependencies ?? {}).map((name) => ({ name, from: project }));
  const directories = new Set<string>();
  while (pending.length > 0) {
    const dependency = pending.pop();
    if (dependency === undefined) break;
    const search = createRequire(join(dependency.from, 'package.json')).resolve.paths(dependency.name) ?? [];
    const location = search
      .map((path) => join(path, dependency.name))
      .find((path) => existsSync(join(path, 'package.json')));
    if (location === undefined) throw new Error('Cannot locate production dependency metadata');
    const directory = realpathSync(location);
    if (directories.has(directory)) continue;
    directories.add(directory);
    const metadata: PackageMetadata = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    for (const name of Object.keys(metadata.dependencies ?? {})) pending.push({ name, from: directory });
  }
  return [...directories];
}

describe('package distribution', () => {
  let root: string;
  let staged: string;
  let env: NodeJS.ProcessEnv;
  let archive: PackedPackage;
  let installed: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'redline-package-'));
    staged = join(root, 'package');
    await mkdir(staged);
    env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: root,
      TEMP: root,
      TMP: root,
      TMPDIR: root,
      npm_config_cache: join(root, 'cache'),
      npm_config_userconfig: join(root, 'absent-npmrc'),
      npm_config_offline: 'true',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
    };
    for (const name of ['package.json', 'README.md', 'LICENSE', 'bin', 'src', 'prompts']) {
      await cp(join(project, name), join(staged, name), { recursive: true });
    }
    // Exercise the actual package allowlist with historical content present.
    for (const path of ['src.pre-v4', 'archive/pre-v4', 'test', '.agents', 'experiments']) {
      await mkdir(join(staged, path), { recursive: true });
      await writeFile(join(staged, path, 'must-not-ship.txt'), 'historical or development content\n');
    }
    execaSync(process.execPath, [join(project, 'scripts/build.js'), join(staged, 'dist')], {
      cwd: project,
      env,
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    // npm pack fails on installed Ajv inside pnpm's linked tree. Copy unchanged package files into the private fixture.
    const dependencies: string[] = [];
    for (const [index, directory] of productionDirectories().entries()) {
      const destination = join(root, 'dependencies', String(index));
      await cp(directory, destination, { recursive: true });
      dependencies.push(destination);
    }
    const packed: readonly PackedPackage[] = JSON.parse(
      execaSync(
        process.execPath,
        npmArguments(['pack', staged, ...dependencies, '--ignore-scripts', '--json', '--pack-destination', root]),
        {
          cwd: root,
          env,
          extendEnv: false,
          maxBuffer: 8 * 1024 * 1024,
        },
      ).stdout,
    );
    const candidate = packed.find((entry) => entry.name === '@dragoscirjan/redline');
    if (candidate === undefined) throw new Error('Redline package archive is missing');
    archive = candidate;
    installed = join(root, 'installed');
    await mkdir(installed);
    // Multiple major versions need explicit local resolution; tarball arguments alone leave npm requesting registry metadata.
    await writeFile(
      join(installed, 'package.json'),
      JSON.stringify({
        private: true,
        overrides: Object.fromEntries(
          packed
            .filter((entry) => entry !== archive)
            .map((entry) => [`${entry.name}@${entry.version}`, `file:${join(root, entry.filename)}`]),
        ),
      }),
    );
    execaSync(
      process.execPath,
      npmArguments([
        'install',
        '--prefix',
        installed,
        '--offline',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--package-lock=false',
        join(root, archive.filename),
      ]),
      { cwd: installed, env, extendEnv: false, maxBuffer: 1024 * 1024 },
    );
    await writeFile(
      join(installed, 'mcp-server.mjs'),
      `
      import { Server } from '@modelcontextprotocol/sdk/server/index.js';
      import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
      import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
      const server = new Server({ name: 'installed-fixture', version: '1' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
        name: 'echo', inputSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
      }] }));
      server.setRequestHandler(CallToolRequestSchema, async request => ({ content: [{ type: 'text', text: request.params.arguments.value }] }));
      await server.connect(new StdioServerTransport());
    `,
    );
  }, 60_000);

  afterAll(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  });

  it('rejects stale JavaScript in build output without deleting unrelated generated files', async () => {
    const output = join(root, 'stale-build');
    const stale = join(output, 'src/harness-executor');
    await mkdir(stale, { recursive: true });
    const old = join(stale, 'retired.js');
    await writeFile(old, 'throw new Error("retired code must not ship");\n');
    const result = execaSync(process.execPath, [join(project, 'scripts/build.js'), output], {
      cwd: installed,
      env,
      extendEnv: false,
      reject: false,
      maxBuffer: 1048576,
    });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('stale JavaScript');
    expect(readFileSync(old, 'utf8')).toBe('throw new Error("retired code must not ship");\n');
  });

  it('ships the compiled Effect boundary without requiring a checkout build', () => {
    expect(archive.files.map((entry) => entry.path)).toContain('dist/application/review.js');
  });

  it('ships Git capture and its source dependencies for both runtime paths', () => {
    expect(archive.files.map((entry) => entry.path)).toEqual(
      expect.arrayContaining([
        'dist/revision-source/git.js',
        'dist/context-bundle.js',
        'dist/review-eligibility.js',
        'src/revision-source/git.ts',
        'src/revision-source/process.ts',
        'src/revision-source/types.ts',
        'src/context-bundle.ts',
        'src/review-eligibility.ts',
      ]),
    );
  });

  it.each(['node', 'bun'] as const)(
    'captures all Git selections with the offline-installed package under %s',
    async (runtime) => {
      const repository = join(root, `capture-repository-${runtime}`);
      await mkdir(repository);
      const gitEnvironment = {
        ...env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@localhost',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@localhost',
        GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
        GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
      };
      const git = (...args: string[]): string =>
        execaSync(
          'git',
          [
            '-C',
            repository,
            '-c',
            'core.hooksPath=/dev/null',
            '-c',
            'core.fsmonitor=false',
            '-c',
            'commit.gpgsign=false',
            ...args,
          ],
          { env: gitEnvironment, extendEnv: false, maxBuffer: 1024 * 1024 },
        ).stdout;
      git('init', '--quiet', '--template=');
      await writeFile(join(repository, 'example.ts'), 'base\n');
      git('add', '.');
      git('commit', '--quiet', '-m', 'base');
      const base = git('rev-parse', 'HEAD');
      await writeFile(join(repository, 'example.ts'), 'committed\n');
      git('add', '.');
      git('commit', '--quiet', '-m', 'head');
      const head = git('rev-parse', 'HEAD');
      await writeFile(join(repository, 'example.ts'), 'staged\n');
      git('add', '.');
      await writeFile(join(repository, 'example.ts'), 'working\n');
      const index = readFileSync(join(repository, '.git/index'));
      const status = git('status', '--porcelain');
      const source = runtime === 'node' ? 'dist/revision-source/git.js' : 'src/revision-source/git.ts';
      const script = `
      import { readFileSync, existsSync } from 'node:fs';
      import { join } from 'node:path';
      import { GitRevisionSource } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
      const results = [];
      for (const selection of ['revision', 'staged', 'unstaged', 'all']) {
        const outputDirectory = join(${JSON.stringify(root)}, 'capture-' + ${JSON.stringify(runtime)} + '-' + selection);
        const captured = await new GitRevisionSource({
          repository: ${JSON.stringify(repository)},
          base: selection === 'revision' ? ${JSON.stringify(base)} : ${JSON.stringify(head)},
          target: selection === 'revision' ? { kind: 'revision', head: ${JSON.stringify(head)}, comparison: 'direct' }
            : { kind: 'worktree', mode: selection, untracked: false },
          outputDirectory,
        }, process.env).capture(AbortSignal.timeout(30_000));
        try {
          const manifest = JSON.parse(readFileSync(join(captured.reviewDirectory, 'manifest.json'), 'utf8'));
          const metadata = JSON.parse(readFileSync(join(outputDirectory, 'capture.json'), 'utf8'));
          results.push({
            selection,
            source: readFileSync(join(captured.sourceDirectory, 'example.ts'), 'utf8'),
            baseSource: readFileSync(join(captured.reviewDirectory, manifest.files[0].baseFile), 'utf8'),
            manifest: { base: manifest.base, head: manifest.head },
            metadata: { base: metadata.base, head: metadata.head },
            snapshot: { base: captured.contextSnapshot.base, head: captured.contextSnapshot.head },
            revisions: readFileSync(join(captured.reviewDirectory, 'revisions.txt'), 'utf8'),
          });
        } finally {
          await captured.dispose();
        }
        if (!existsSync(join(captured.reviewDirectory, 'manifest.json'))) throw new Error('dispose removed capture artifacts');
      }
      console.log(JSON.stringify(results));
    `;
      const result = execaSync(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        maxBuffer: 1024 * 1024,
        timeout: 60_000,
      });
      interface CaptureResult {
        readonly selection: string;
        readonly source: string;
        readonly baseSource: string;
        readonly manifest: { readonly base: string; readonly head: string };
        readonly metadata: { readonly base: string; readonly head: string };
        readonly snapshot: { readonly base: string; readonly head: string };
        readonly revisions: string;
      }
      const results: readonly CaptureResult[] = JSON.parse(result.stdout);
      expect(results).toMatchObject([
        { selection: 'revision', source: 'committed\n', baseSource: 'base\n', manifest: { base, head } },
        { selection: 'staged', source: 'staged\n', baseSource: 'committed\n' },
        { selection: 'unstaged', source: 'working\n', baseSource: 'staged\n' },
        { selection: 'all', source: 'working\n', baseSource: 'committed\n' },
      ]);
      for (const captured of results) {
        expect(captured.metadata).toEqual(captured.manifest);
        expect(captured.snapshot).toEqual(captured.manifest);
        expect(captured.revisions).toBe(`base=${captured.manifest.base}\nhead=${captured.manifest.head}\n`);
      }
      expect(readFileSync(join(repository, '.git/index'))).toEqual(index);
      expect(readFileSync(join(repository, 'example.ts'), 'utf8')).toBe('working\n');
      expect(git('rev-parse', 'HEAD')).toBe(head);
      expect(git('status', '--porcelain')).toBe(status);
    },
    60_000,
  );

  it('ships each approved architecture module for both runtime paths', () => {
    const paths = archive.files.map((entry) => entry.path);
    expect(paths).toEqual(
      expect.arrayContaining(architectureModules.flatMap((module) => [`dist/${module}.js`, `src/${module}.ts`])),
    );
    for (const helper of ['openai-state', 'openai-transport']) {
      expect(paths).not.toContain(`src/model-runtime/drivers/${helper}.ts`);
      expect(paths).not.toContain(`dist/model-runtime/drivers/${helper}.js`);
    }
  });

  it.each(['node', 'bun'])('imports all installed architecture prototypes safely using %s', (runtime) => {
    const directory = runtime === 'node' ? 'dist' : 'src';
    const extension = runtime === 'node' ? '.js' : '.ts';
    const paths = architectureModules.map(
      (module) => './node_modules/@dragoscirjan/redline/' + directory + '/' + module + extension,
    );
    const script = `
      for (const path of ${JSON.stringify(paths)}) await import(path);
      console.log('architecture-imports-ready');
    `;
    const result = execaSync(runtime, ['--input-type=module', '-e', script], {
      cwd: installed,
      env,
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    expect(result.stdout).toBe('architecture-imports-ready');
  });

  it.each(['node', 'bun'])('uses the installed bounded MCP client with a real child under %s', (runtime) => {
    const source = runtime === 'node' ? 'dist/mcp/client.js' : 'src/mcp/client.ts';
    const script = `
      import { Effect } from 'effect';
      import { McpClient } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
      const client = new McpClient({ profile: 'local' });
      const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
        const session = yield* client.connect({ id: 'installed', required: true, tools: [{ name: 'echo', readOnly: true }], transport: {
          kind: 'stdio', executable: process.execPath, args: [${JSON.stringify(join(installed, 'mcp-server.mjs'))}],
          cwd: process.cwd(), environment: {}, credentials: {},
        } });
        const catalog = yield* client.listTools(session);
        const result = yield* client.callTool(session, { name: 'echo', arguments: { value: 'installed-mcp' } });
        return { count: catalog.length, result };
      })));
      console.log(JSON.stringify(result));
    `;
    const result = execaSync(runtime, ['--input-type=module', '-e', script], {
      cwd: installed,
      env,
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    expect(JSON.parse(result.stdout)).toMatchObject({
      count: 1,
      result: { status: 'success', content: [{ type: 'text', text: 'installed-mcp' }] },
    });
  });

  it.each([
    ['node', 'json'],
    ['node', 'sse'],
    ['bun', 'json'],
    ['bun', 'sse'],
  ] as const)('uses the installed %s client over loopback HTTP %s', async (runtime, responseMode) => {
    const fixture = await fixtureHttp({}, responseMode);
    try {
      const source = runtime === 'node' ? 'dist/mcp/client.js' : 'src/mcp/client.ts';
      const script = `
          import { Effect } from 'effect';
          import { McpClient } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
          const client = new McpClient({ profile: 'untrusted-ci' });
          const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
            const session = yield* client.connect({ id: 'installed-http', required: true,
              tools: [{ name: 'echo', readOnly: true }],
              transport: { kind: 'http', url: ${JSON.stringify(fixture.url)}, headers: {}, credentials: {} },
            });
            const catalog = yield* client.listTools(session);
            const result = yield* client.callTool(session, { name: 'echo', arguments: { value: 'installed-http' } });
            return { count: catalog.length, result };
          })));
          console.log(JSON.stringify(result));
        `;
      const result = await execa(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        maxBuffer: 1024 * 1024,
        timeout: 4000,
      });
      expect(JSON.parse(result.stdout)).toMatchObject({
        count: 1,
        result: { status: 'success', structuredContent: { value: 'installed-http' } },
      });
    } finally {
      await new Promise<void>((resolve) => {
        fixture.server.close(() => resolve());
        fixture.server.closeAllConnections();
      });
    }
  });

  it('excludes historical and development content even when present during packing', () => {
    expect(
      archive.files.filter(
        (entry) =>
          /^(?:src\.pre-v4|archive|test|node_modules|\.agents|experiments)\//u.test(entry.path) ||
          /\.(?:test|fixture)\.[cm]?[jt]s$/u.test(entry.path) ||
          entry.path.endsWith('.bats'),
      ),
    ).toEqual([]);
  });

  it.each(['@earendil-works/pi-durable', '@earendil-works/pi-ai', '@earendil-works/chord'])(
    'does not install the unimplemented Pi Durable runtime dependency %s',
    (name) => {
      expect(existsSync(join(installed, 'node_modules', name))).toBe(false);
    },
  );

  it.each([
    ['node', 'chat'],
    ['node', 'responses'],
    ['bun', 'chat'],
    ['bun', 'responses'],
  ] as const)('uses the installed native OpenAI %s driver over loopback %s', async (runtime, api) => {
    const fixture = await wireFixture(api);
    try {
      const source =
        runtime === 'node' ? 'dist/model-runtime/drivers/openai.js' : 'src/model-runtime/drivers/openai.ts';
      const script = `
          import { Effect } from 'effect';
          import { OpenAiDriver } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
          const result = await Effect.runPromise(new OpenAiDriver().generate(
            ${JSON.stringify(fixtureBinding(fixture.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'))},
            ${JSON.stringify(fixtureRequest())}));
          console.log(JSON.stringify({ text: result.text, finish: result.finish, usage: result.usage }));
        `;
      const result = await execa(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
      });
      expect(JSON.parse(result.stdout)).toMatchObject({
        text: 'Synthetic answer.',
        finish: 'stop',
        usage: { inputTokens: api === 'chat' ? 11 : 13 },
      });
      expect(fixture.requests).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  });

  it.each([
    ['node', 'chat'],
    ['node', 'responses'],
    ['bun', 'chat'],
    ['bun', 'responses'],
  ] as const)('cancels an installed %s SDK request while native %s HTTP work is active', async (runtime, api) => {
    let closed = false;
    const fixture = await wireFixture(api, (_input, response) => {
      response.once('close', () => {
        closed = true;
      });
    });
    try {
      const source =
        runtime === 'node' ? 'dist/model-runtime/drivers/openai.js' : 'src/model-runtime/drivers/openai.ts';
      const request = fixtureRequest();
      const script = `
          import { Effect } from 'effect';
          import { OpenAiDriver } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 500);
          try {
            await Effect.runPromise(new OpenAiDriver().generate(
              ${JSON.stringify(fixtureBinding(fixture.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'))},
              ${JSON.stringify({ ...request, limits: { ...request.limits, timeoutMs: 10_000 } })}), { signal: controller.signal });
            throw new Error('Unexpected completion');
          } catch (error) {
            if (!controller.signal.aborted) throw error;
            console.log('cancelled');
          } finally { clearTimeout(timer); }
        `;
      const result = await execa(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        timeout: 5_000,
        maxBuffer: 1024 * 1024,
      });
      expect(result.stdout).toBe('cancelled');
      expect(fixture.requests).toHaveLength(1);
      await expect.poll(() => closed, { timeout: 1000 }).toBe(true);
    } finally {
      await fixture.close();
    }
  });

  it.each([
    ['node', 'chat'],
    ['node', 'responses'],
    ['bun', 'chat'],
    ['bun', 'responses'],
  ] as const)('runs an installed %s conversation through native %s and real MCP', async (runtime, api) => {
    let turns = 0;
    const model = await wireFixture(api, (_request, response) => {
      turns++;
      const args = JSON.stringify({ value: 'synthetic' });
      const call =
        api === 'chat'
          ? {
              ...chatReply(),
              choices: [
                {
                  index: 0,
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      { id: 'installed-call', type: 'function', function: { name: 'lookup', arguments: args } },
                    ],
                  },
                },
              ],
            }
          : {
              ...responsesReply(),
              output: [
                {
                  type: 'function_call',
                  id: 'installed-native',
                  call_id: 'installed-call',
                  name: 'lookup',
                  arguments: args,
                },
              ],
            };
      response.end(
        JSON.stringify(
          turns === 1
            ? call
            : api === 'chat'
              ? chatReply('{"answer":"installed"}')
              : responsesReply('{"answer":"installed"}'),
        ),
      );
    });
    const tool = await fixtureHttp();
    try {
      const extension = runtime === 'node' ? 'js' : 'ts';
      const directory = runtime === 'node' ? 'dist' : 'src';
      const module = (name: string): string =>
        JSON.stringify(`./node_modules/@dragoscirjan/redline/${directory}/${name}.${extension}`);
      const request = {
        ...conversationRequest(),
        tools: [
          {
            definition: {
              name: 'lookup',
              description: 'Read synthetic data.',
              parameters: {
                type: 'object',
                properties: { value: { type: 'string' } },
                required: ['value'],
                additionalProperties: false,
              },
            },
            route: { kind: 'mcp', connectionId: 'fixture', name: 'echo' },
          },
        ],
      };
      const script = `
        import { Effect } from 'effect';
        import { RunBudget } from ${module('application/budget')};
        import { McpClient } from ${module('mcp/client')};
        import { ToolDispatcher } from ${module('mcp/tools')};
        import { ModelConversation } from ${module('model-runtime/conversation')};
        import { OpenAiDriver } from ${module('model-runtime/drivers/openai')};
        const mcp = new McpClient({ profile: 'local' });
        const result = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
          const session = yield* mcp.connect(${JSON.stringify({ id: 'fixture', required: true, tools: [{ name: 'echo', readOnly: true }], transport: { kind: 'http', url: tool.url, headers: {}, credentials: {} } })});
          yield* mcp.listTools(session);
          return yield* new ModelConversation().run(
            ${JSON.stringify(fixtureBinding(model.baseURL, api === 'chat' ? 'openai-chat-completions' : 'openai-responses'))},
            ${JSON.stringify(request)}, {
              driver: new OpenAiDriver(), tools: new ToolDispatcher(), budget: new RunBudget(${JSON.stringify(conversationLimits)}),
              toolContext: { mcp, sessions: new Map([['fixture', session]]), capture: {
                sourceDirectory: '/unused', reviewDirectory: '/unused', dispose: async () => undefined,
              } },
            });
        })));
        console.log(JSON.stringify({ kind: result.kind, candidate: result.candidate, turns: result.turns, toolCalls: result.toolCalls, active: mcp.usage().active }));
      `;
      const result = await execa(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
      });
      expect(JSON.parse(result.stdout)).toEqual({
        kind: 'candidate',
        candidate: { answer: 'installed' },
        turns: 2,
        toolCalls: 1,
        active: 0,
      });
    } finally {
      await model.close();
      tool.server.closeAllConnections();
      await new Promise<void>((resolve) => tool.server.close(() => resolve()));
    }
  });

  it.each(['node', 'bun'])('reports honest installed-package status using %s', (runtime) => {
    const entry = join(installed, 'node_modules/@dragoscirjan/redline/bin/redline.mjs');
    const result = execaSync(process.execPath, [entry, 'status', '--json'], {
      cwd: installed,
      env: { ...env, REDLINE_ENV: runtime },
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    expect(JSON.parse(result.stdout)).toMatchObject({
      phase: 'local-review',
      review: 'local-git',
      modelRuntime: 'openai-chat-and-responses',
      mcp: 'configured-local',
      publication: 'not-implemented',
      docker: 'local-review-candidate',
    });
    const human = execaSync(process.execPath, [entry, 'status'], {
      cwd: installed,
      env: { ...env, REDLINE_ENV: runtime },
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    expect(human.stdout).toContain('Docker delivery is a local-review candidate.');
    expect(human.stdout).toContain('RPC and publication are not implemented.');
  });

  it.each(['node', 'bun'])('persists and formats warmup diagnostics using the installed %s module', async (runtime) => {
    const model = await wireFixture('chat', (_request, response) =>
      response.end(JSON.stringify(chatReply(JSON.stringify(warmupClaims)))),
    );
    try {
      const directory = runtime === 'node' ? 'dist' : 'src';
      const extension = runtime === 'node' ? '.js' : '.ts';
      const module = (name: string) =>
        JSON.stringify(`./node_modules/@dragoscirjan/redline/${directory}/${name}${extension}`);
      const captureRoot = join(root, `warmup-${runtime}`);
      const capture = {
        sourceDirectory: join(captureRoot, 'source'),
        reviewDirectory: join(captureRoot, 'review'),
        contextSnapshot: { repository: 'synthetic', base: 'a'.repeat(40), head: 'b'.repeat(40) },
      };
      await mkdir(capture.sourceDirectory, { recursive: true });
      await mkdir(capture.reviewDirectory);
      const { maxOutputTokens, limits } = conversationRequest();
      const script = `
        import { Effect } from 'effect';
        import { WarmupService } from ${module('application/warmup')};
        import { RunBudget } from ${module('application/budget')};
        import { ModelConversation } from ${module('model-runtime/conversation')};
        import { OpenAiDriver } from ${module('model-runtime/drivers/openai')};
        import { McpClient } from ${module('mcp/client')};
        import { ToolDispatcher } from ${module('mcp/tools')};
        import { readWarmupReport } from ${module('review/warmup-artifact')};
        import { formatWarmupReport } from ${module('reporter/cli/warmup')};
        const capture = { ...${JSON.stringify(capture)}, dispose: async () => {} };
        const report = await Effect.runPromise(Effect.scoped(new WarmupService().run({
          binding: ${JSON.stringify(fixtureBinding(model.baseURL))}, controls: ${JSON.stringify({ maxOutputTokens, limits })},
          components: {}, indexing: { mode: 'disabled' }
        }, { driver: new OpenAiDriver(), conversation: new ModelConversation(), tools: new ToolDispatcher(),
          budget: new RunBudget(${JSON.stringify(conversationLimits)}), secrets: [],
          toolContext: { capture, mcp: new McpClient({ profile: 'local' }), sessions: new Map() }
        })));
        const persisted = await readWarmupReport(capture);
        console.log(JSON.stringify({ kind: report.kind, gate: persisted.gate,
          formatted: formatWarmupReport(persisted, { color: false }).includes('Warmup ready.') }));
      `;
      const result = await execa(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        maxBuffer: 1024 * 1024,
      });
      expect(JSON.parse(result.stdout)).toEqual({ kind: 'warmup-diagnostics', gate: 'ready', formatted: true });
    } finally {
      await model.close();
    }
  });

  it.each(['node', 'bun'])(
    'loads the installed review service with %s and rejects missing trusted configuration',
    (runtime) => {
      const source = runtime === 'node' ? 'dist/application/review.js' : 'src/application/review.ts';
      const script = `
      import { Effect } from 'effect';
      import { ReviewApplication } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
      const error = await Effect.runPromise(Effect.gen(function* () {
        const application = yield* ReviewApplication;
        return yield* application.review({
          repository: '/unused/repository', base: 'base',
          target: { kind: 'revision', head: 'head', comparison: 'direct' },
        });
      }).pipe(Effect.provide(ReviewApplication.layer), Effect.flip));
      console.log(error.message);
    `;
      const result = execaSync(runtime, ['--input-type=module', '-e', script], {
        cwd: installed,
        env,
        extendEnv: false,
        maxBuffer: 1024 * 1024,
      });
      expect(result.stdout).toContain('requires trusted configuration');
    },
  );

  it.each(['node', 'bun'])('captures a real Git change using the offline-installed %s module', async (runtime) => {
    const repository = join(root, 'repository-' + runtime);
    await mkdir(repository);
    const gitEnv = {
      ...env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@localhost',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@localhost',
    };
    const git = (...args: string[]): string =>
      execaSync('git', ['-C', repository, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
        env: gitEnv,
        extendEnv: false,
        maxBuffer: 1024 * 1024,
      }).stdout;
    git('init', '--quiet', '--template=');
    await writeFile(join(repository, 'example.ts'), 'before\n');
    git('add', '.');
    git('commit', '--quiet', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    await writeFile(join(repository, 'example.ts'), 'after\n');
    git('add', '.');
    git('commit', '--quiet', '-m', 'head');
    const head = git('rev-parse', 'HEAD');
    const source = runtime === 'node' ? 'dist/revision-source/git.js' : 'src/revision-source/git.ts';
    const request = {
      repository,
      base,
      target: { kind: 'revision', head, comparison: 'direct' },
      outputDirectory: join(root, 'capture-' + runtime),
    };
    const script = `
      import { readFile } from 'node:fs/promises';
      import { join } from 'node:path';
      import { GitRevisionSource } from ${JSON.stringify('./node_modules/@dragoscirjan/redline/' + source)};
      const captured = await new GitRevisionSource(${JSON.stringify(request)}, process.env).capture(new AbortController().signal);
      try {
        const manifest = JSON.parse(await readFile(join(captured.reviewDirectory, 'manifest.json'), 'utf8'));
        const source = await readFile(join(captured.sourceDirectory, 'example.ts'), 'utf8');
        console.log(JSON.stringify({ source, base: manifest.base, head: manifest.head }));
      } finally { await captured.dispose(); }
    `;
    const result = execaSync(runtime, ['--input-type=module', '-e', script], {
      cwd: installed,
      env,
      extendEnv: false,
      maxBuffer: 1024 * 1024,
    });
    expect(JSON.parse(result.stdout)).toEqual({ source: 'after\n', base, head });
  });

  function reviewCommand(
    runtime: 'node' | 'bun',
    fixture: Awaited<ReturnType<typeof reviewFixture>>,
    configuration: string | null = join(fixture.root, 'configuration.json'),
    entry: 'redline.mjs' | 'redline-review.mjs' = 'redline.mjs',
    home?: string,
    verbose = false,
    progress = false,
  ) {
    return execa(
      process.execPath,
      [
        join(installed, 'node_modules/@dragoscirjan/redline/bin', entry),
        ...(entry === 'redline.mjs' ? ['review'] : []),
        ...(verbose ? ['--verbose'] : []),
        ...(progress ? ['--progress'] : []),
        '--repository',
        fixture.repository,
        '--base',
        fixture.base,
        '--head',
        fixture.head,
        '--comparison',
        'direct',
        ...(configuration === null ? [] : ['--config', configuration]),
        '--output',
        fixture.outputDirectory,
      ],
      {
        cwd: installed,
        env: {
          ...env,
          ...fixture.environment,
          ...(home === undefined ? {} : { HOME: home, USERPROFILE: home }),
          REDLINE_ENV: runtime,
          OPENAI_API_KEY: 'unselected-ambient-key',
        },
        extendEnv: false,
        reject: false,
        timeout: 10000,
        forceKillAfterDelay: 1000,
        maxBuffer: 1048576,
      },
    );
  }

  it.each([
    ['node', 'openai-chat-completions'],
    ['node', 'openai-responses'],
    ['bun', 'openai-chat-completions'],
    ['bun', 'openai-responses'],
  ] as const)('runs an installed %s command through %s and MCP to validated artifacts', async (runtime, protocol) => {
    const metadata = {
      reasoning: 'Synthetic OpenRouter reasoning.',
      reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque-installed-fixture', index: 0 }],
    };
    const fixture = await reviewFixture(
      {
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        contextRequests: [],
        findings: [finding({ title: 'The retry exposes synthetic-tool-token in diagnostics' })],
      },
      protocol === 'openai-chat-completions' ? { chatFields: metadata } : {},
    );
    try {
      const configuration = join(fixture.root, 'configuration.json');
      await writeFile(
        configuration,
        JSON.stringify({
          ...fixture.configuration,
          bindings: fixture.configuration.bindings.map((binding) => ({
            ...binding,
            protocol,
            provider: protocol === 'openai-chat-completions' ? 'openrouter' : binding.provider,
            controls: { ...binding.controls, reasoning: { effort: 'high' } },
          })),
        }),
      );
      const before = fixture.git('status', '--porcelain');
      const result = await reviewCommand(runtime, fixture, configuration);
      const document = JSON.parse(readFileSync(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toContain('UNSANDBOXED');
      expect(result.stdout).toContain('REDLINE  COMPLETED');
      expect(document).toMatchObject({
        version: 4,
        status: 'completed',
        coverage: { complete: true },
        verdict: { status: 'blocked' },
        findings: [{ evidence: 'return retry(request);', startLine: 3, endLine: 3 }],
      });
      const reports = join(fixture.outputDirectory, 'reviews');
      const provenance = readFileSync(join(reports, 'provenance.json'));
      expect(JSON.parse(provenance.toString())).toMatchObject({
        version: 1,
        entries: expect.arrayContaining([
          {
            path: 'source/run.ts',
            bytes: 31,
            sha256: '09af06f0d0e6835d8771fa7adc3d8c10e9be393e825ae56387510795148701a1',
          },
        ]),
      });
      expect(result.stdout).toContain('Provenance SHA-256: ' + createHash('sha256').update(provenance).digest('hex'));
      expect(document.findings[0].title).toContain('[REDACTED]');
      expect(readFileSync(join(reports, 'review.md'), 'utf8')).toContain('REDACTED');
      const persisted = readdirSync(reports)
        .map((name) => readFileSync(join(reports, name), 'utf8'))
        .join('\n');
      for (const secret of ['synthetic-selected-token', 'synthetic-tool-token', 'unselected-ambient-key']) {
        expect(persisted + result.stdout + result.stderr).not.toContain(secret);
      }
      expect(fixture.authorizations.length).toBeGreaterThan(0);
      expect(fixture.authorizations.every((value) => value === 'Bearer synthetic-selected-token')).toBe(true);
      expect(fixture.toolAuthorizations).toContain('synthetic-tool-token');
      expect(JSON.stringify(fixture.modelRequests)).not.toContain('synthetic-tool-token');
      const preservesReasoning = fixture.modelRequests.some(
        (request) =>
          Array.isArray(request.messages) &&
          request.messages.some(
            (message) =>
              message.role === 'assistant' &&
              message.reasoning === metadata.reasoning &&
              JSON.stringify(message.reasoning_details) === JSON.stringify(metadata.reasoning_details),
          ),
      );
      expect(preservesReasoning).toBe(protocol === 'openai-chat-completions');
      expect(persisted).not.toContain('opaque-installed-fixture');
      expect(persisted).not.toContain('Synthetic OpenRouter reasoning.');
      expect(
        fixture.modelRequests.every((request) => {
          const reasoning = request.reasoning;
          return protocol === 'openai-chat-completions'
            ? request.reasoning_effort === 'high'
            : reasoning !== null &&
                typeof reasoning === 'object' &&
                'effort' in reasoning &&
                reasoning.effort === 'high';
        }),
      ).toBe(true);
      expect(fixture.git('status', '--porcelain')).toBe(before);
      expect(readFileSync(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toBe(
        'one\ntwo\nreturn retry(request);\n',
      );
      expect(result.stdout).not.toContain('\u001b');
      expect(fixture.calls).toContain('echo');
    } finally {
      await fixture.close();
    }
  });

  it.each([
    ['node', 'redline.mjs', false, true],
    ['node', 'redline-review.mjs', true, false],
    ['bun', 'redline.mjs', true, false],
    ['bun', 'redline-review.mjs', false, true],
  ] as const)(
    'uses the private default in installed %s %s with verbose=%s and progress=%s',
    async (runtime, entry, verbose, progress) => {
      const fixture = await reviewFixture(undefined, { fenceWithoutJsonObject: true });
      try {
        const directory = join(fixture.root, '.config/redline');
        await mkdir(directory, { recursive: true });
        await writeFile(
          join(directory, 'redline.json'),
          JSON.stringify({
            ...fixture.configuration,
            outputMode: 'json-object',
            bindings: fixture.configuration.bindings.map((binding) => ({
              ...binding,
              capabilities: { ...binding.capabilities, jsonObject: true },
            })),
          }),
        );
        const result = await reviewCommand(runtime, fixture, null, entry, fixture.root, verbose, progress);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('REDLINE  COMPLETED');
        expect(result.stdout).toContain('Reports');
        expect(result.stdout.includes('Synthetic fixture does not attest semantic analysis.')).toBe(verbose);
        expect(result.stderr.includes('Progress: Review completed.')).toBe(progress);
        expect(result.stderr).not.toContain('- clean run.ts');
        expect(result.stderr).not.toContain('• clean run.ts');
        expect(result.stderr).not.toContain('\u001b');
        expect(result.stderr).not.toContain('\r');
        expect(result.stdout).not.toContain('Progress:');
        expect(fixture.modelRequests).toHaveLength(3);
        expect(JSON.parse(readFileSync(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).status).toBe(
          'completed',
        );
        expect(
          fixture.modelRequests.every((request) => {
            const format = request.response_format;
            return format !== null && typeof format === 'object' && 'type' in format && format.type === 'json_object';
          }),
        ).toBe(true);
      } finally {
        await fixture.close();
      }
    },
  );

  describe.each(['node', 'bun'] as const)('installed %s review failures', (runtime) => {
    it('explains a missing default before any model calls', async () => {
      const fixture = await reviewFixture();
      try {
        const result = await reviewCommand(runtime, fixture, null, 'redline.mjs', fixture.root);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('configuration file not found');
        expect(result.stderr).toContain('~/.config/redline/redline.json');
        expect(fixture.modelRequests).toEqual([]);
        expect(existsSync(join(fixture.root, '.config/redline/redline.json'))).toBe(false);
      } finally {
        await fixture.close();
      }
    });

    it('rejects repository-owned configuration before model disclosure', async () => {
      const fixture = await reviewFixture();
      try {
        const configuration = join(fixture.repository, 'configuration.json');
        await writeFile(configuration, JSON.stringify(fixture.configuration));
        const result = await reviewCommand(runtime, fixture, configuration);
        expect(result.exitCode).toBe(2);
        expect(fixture.modelRequests).toEqual([]);
        expect(existsSync(fixture.outputDirectory)).toBe(false);
      } finally {
        await fixture.close();
      }
    });

    it.each(['invalid-evidence', 'credential-response', 'model-budget'] as const)(
      'retains incomplete artifacts for %s without claiming a clean review',
      async (scenario) => {
        const fixture = await reviewFixture(
          scenario === 'model-budget'
            ? undefined
            : {
                version: 4,
                fileId: '000001',
                outcome: 'findings',
                contextRequests: [],
                findings: [
                  finding(
                    scenario === 'invalid-evidence'
                      ? { evidence: 'invented source' }
                      : { title: 'The model returned synthetic-selected-token' },
                  ),
                ],
              },
        );
        try {
          if (scenario === 'model-budget') fixture.configuration.run.maxModelCalls = 1;
          await writeFile(join(fixture.root, 'configuration.json'), JSON.stringify(fixture.configuration));
          const result = await reviewCommand(runtime, fixture);
          expect(result.exitCode).toBe(1);
          expect(result.stdout).toContain('REDLINE  INCOMPLETE');
          const reports = join(fixture.outputDirectory, 'reviews');
          expect(JSON.parse(readFileSync(join(reports, 'review.json'), 'utf8'))).toMatchObject({
            status: 'incomplete',
            coverage: { complete: false },
            findings: [],
            verdict: { status: 'inconclusive' },
          });
          const persisted = readdirSync(reports)
            .map((name) => readFileSync(join(reports, name), 'utf8'))
            .join('\n');
          expect(persisted + result.stdout + result.stderr).not.toContain('synthetic-selected-token');
          expect(readFileSync(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toBe(
            'one\ntwo\nreturn retry(request);\n',
          );
        } finally {
          await fixture.close();
        }
      },
    );

    it('runs the alternate executable and preserves its artifacts when output is reused', async () => {
      const fixture = await reviewFixture();
      try {
        await writeFile(join(fixture.root, 'configuration.json'), JSON.stringify(fixture.configuration));
        expect((await reviewCommand(runtime, fixture, undefined, 'redline-review.mjs')).exitCode).toBe(0);
        const json = join(fixture.outputDirectory, 'reviews/review.json');
        const markdown = join(fixture.outputDirectory, 'reviews/review.md');
        const saved = [readFileSync(json, 'utf8'), readFileSync(markdown, 'utf8')];
        const calls = fixture.modelRequests.length;
        expect((await reviewCommand(runtime, fixture)).exitCode).toBe(1);
        expect([readFileSync(json, 'utf8'), readFileSync(markdown, 'utf8')]).toEqual(saved);
        expect(fixture.modelRequests).toHaveLength(calls);
        expect(fixture.git('status', '--porcelain')).toBe('');
      } finally {
        await fixture.close();
      }
    });

    it('exits 1 rather than claiming completion when the shared deadline expires', async () => {
      const fixture = await reviewFixture(undefined, { delayReviewMs: 10000 });
      try {
        fixture.configuration.run.timeoutMs = 1000;
        await writeFile(join(fixture.root, 'configuration.json'), JSON.stringify(fixture.configuration));
        const result = await reviewCommand(runtime, fixture);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).not.toContain('REDLINE  COMPLETED');
        expect(fixture.git('status', '--porcelain')).toBe('');
      } finally {
        await fixture.close();
      }
    });

    it.each(['SIGINT', 'SIGTERM'] as const)('cancels owned SDK work on %s and exits 130', async (signal) => {
      const fixture = await reviewFixture(undefined, { delayReviewMs: 10000 });
      await writeFile(join(fixture.root, 'configuration.json'), JSON.stringify(fixture.configuration));
      const child = reviewCommand(runtime, fixture);
      try {
        for (let i = 0; i < 250 && fixture.modelRequests.length < 2; i++) await delay(20);
        expect(fixture.modelRequests.length).toBeGreaterThanOrEqual(2);
        child.kill(signal);
        expect((await child).exitCode).toBe(130);
        expect(fixture.git('status', '--porcelain')).toBe('');
      } finally {
        child.kill('SIGTERM');
        await child;
        await fixture.close();
      }
    });
  });

  it.each([
    ['node', 'redline.mjs', 'review'],
    ['node', 'redline.mjs', 'rpc'],
    ['node', 'redline-review.mjs'],
    ['bun', 'redline.mjs', 'review'],
    ['bun', 'redline.mjs', 'rpc'],
    ['bun', 'redline-review.mjs'],
  ])('rejects installed %s %s %s without a review result', (runtime, entry, command?: string) => {
    const binary = join(installed, 'node_modules/@dragoscirjan/redline/bin', entry);
    const result = execaSync(process.execPath, [binary, ...(command === undefined ? [] : [command])], {
      cwd: installed,
      env: { ...env, REDLINE_ENV: runtime },
      extendEnv: false,
      reject: false,
      maxBuffer: 1024 * 1024,
    });
    expect({
      exitCode: result.exitCode,
      stdout: result.stdout,
      rejected:
        command === 'rpc'
          ? result.stderr.includes('execution is not implemented')
          : result.stderr.includes('invalid command or option'),
    }).toEqual({ exitCode: 2, stdout: '', rejected: true });
  });
});
