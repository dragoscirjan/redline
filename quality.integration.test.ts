import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';

const project = fileURLToPath(new URL('./', import.meta.url));

function runTool(tool: string, args: string[], input: string) {
  return execa('pnpm', ['exec', tool, ...args], {
    cwd: project,
    // Do not inherit pnpm's recursive/workspace settings from the test runner.
    extendEnv: false,
    env: { PATH: process.env.PATH, CI: 'true', npm_config_offline: 'true' },
    input,
    reject: false,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  });
}

it('formats TypeScript with the project Tempel configuration through the real CLI', async () => {
  const result = await runTool(
    'prettier',
    ['--config', 'prettier.config.mjs', '--stdin-filepath', 'src/quality-probe.ts'],
    'export const message="hello"\n',
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("export const message = 'hello';");
});

it('fails check mode for unformatted TypeScript rather than silently rewriting it', async () => {
  const args = ['--config', 'prettier.config.mjs', '--check', '--stdin-filepath', 'src/quality-probe.ts'];
  const valid = await runTool('prettier', args, "export const message = 'hello';\n");
  expect(valid.exitCode).toBe(0);
  const invalid = await runTool('prettier', args, 'export const message="hello"\n');
  expect(invalid.exitCode).toBe(1);
  expect(invalid.stdout).toBe('(stdin)');
});

it('enforces the Tempel node import rule through the real ESLint CLI', async () => {
  const args = [
    '--config',
    'eslint.config.mjs',
    '--stdin',
    '--stdin-filename',
    'src/quality-probe.ts',
    '--format',
    'json',
  ];
  const valid = await runTool('eslint', args, 'export const answer = 42;\n');
  expect(valid.exitCode).toBe(0);
  const reserved = await runTool('eslint', args, 'export function reserved(_context: unknown) {\n  return 42;\n}\n');
  expect(reserved.exitCode).toBe(0);
  const unused = await runTool('eslint', args, 'export function accidental(context: unknown) {\n  return 42;\n}\n');
  expect(unused.exitCode).toBe(1);
  expect(JSON.parse(unused.stdout)[0].messages).toEqual(
    expect.arrayContaining([expect.objectContaining({ ruleId: '@typescript-eslint/no-unused-vars', severity: 2 })]),
  );
  const invalid = await runTool('eslint', args, "import fs from 'fs';\n\nexport default fs;\n");
  expect(invalid.exitCode).toBe(1);
  expect(JSON.parse(invalid.stdout)[0].messages).toEqual(
    expect.arrayContaining([expect.objectContaining({ ruleId: 'node-import/prefer-node-protocol', severity: 2 })]),
  );
});

it.each(['.dockerignore', 'bin/redline.bats'])('does not parse unsupported input %s as TypeScript', async (path) => {
  const result = await runTool('prettier', ['--config', 'prettier.config.mjs', '--file-info', path], '');
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ inferredParser: null });
});

it.each([
  '.agents/quality-probe.ts',
  'archive/quality-probe.ts',
  'src.pre-v4/quality-probe.ts',
  'dist/quality-probe.ts',
  'coverage/quality-probe.ts',
])('excludes non-active or non-owned formatting input %s through the CLI', async (path) => {
  const result = await runTool('prettier', ['--config', 'prettier.config.mjs', '--file-info', path], '');
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ ignored: true });
});

it('accepts ordinary Conventional Commit scopes and rejects invalid messages through Commitlint', async () => {
  const args = ['--config', 'commitlint.config.mjs'];
  const valid = await runTool('commitlint', args, 'chore(quality): configure tool validation\n');
  expect(valid.exitCode).toBe(0);
  const invalid = await runTool('commitlint', args, 'quick fix\n');
  expect(invalid.exitCode).toBe(1);
  expect(invalid.stdout + invalid.stderr).toContain('type-empty');
});

it('checks only the selected real Git commit range through the project command', async () => {
  const root = await mkdtemp(join(tmpdir(), 'redline-commitlint-'));
  try {
    const home = join(root, 'home');
    const hooks = join(root, 'empty-hooks');
    await mkdir(home);
    await mkdir(hooks);
    await writeFile(join(home, 'gitconfig'), '');
    await symlink(join(project, 'node_modules'), join(root, 'node_modules'), 'junction');
    const manifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ private: true, type: 'module', scripts: { commitlint: manifest.scripts.commitlint } }),
    );
    await writeFile(join(root, 'commitlint.config.mjs'), await readFile(join(project, 'commitlint.config.mjs')));
    const env = {
      PATH: process.env.PATH,
      // Preserve the prepared Corepack cache, not the contributor's Git configuration.
      HOME: process.env.HOME,
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
      COREPACK_HOME: process.env.COREPACK_HOME,
      COREPACK_ENABLE_NETWORK: '0',
      XDG_CONFIG_HOME: home,
      GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      CI: 'true',
      npm_config_offline: 'true',
    };
    const run = (command: string, args: string[], extra: Record<string, string> = {}) =>
      execa(command, args, {
        cwd: root,
        extendEnv: false,
        env: { ...env, ...extra },
        timeout: 15_000,
        reject: false,
        maxBuffer: 1024 * 1024,
      });
    expect((await run('git', ['init', '--quiet', `--template=${hooks}`])).exitCode).toBe(0);
    const commit = async (message: string) => {
      const created = await run('git', [
        '-c',
        `core.hooksPath=${hooks}`,
        '-c',
        'user.name=Quality fixture',
        '-c',
        'user.email=quality@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '--quiet',
        '-m',
        message,
      ]);
      expect(created.exitCode).toBe(0);
      return (await run('git', ['rev-parse', 'HEAD'])).stdout;
    };
    const base = await commit('chore: initial fixture');
    const invalid = await commit('quick fix');
    const valid = await commit('chore(quality): valid selected change');
    const rejected = await run('pnpm', ['run', 'commitlint'], { COMMITLINT_FROM: base, COMMITLINT_TO: invalid });
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.stdout + rejected.stderr).toContain('type-empty');
    const accepted = await run('pnpm', ['run', 'commitlint'], { COMMITLINT_FROM: invalid, COMMITLINT_TO: valid });
    expect(accepted.exitCode).toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('declares every required quality stage in the approved local order', async () => {
  // CI invokes pnpm directly; inspecting task data must not require an ambient Mise installation.
  const source = await readFile(new URL('./mise.toml', import.meta.url), 'utf8');
  const section = source.split(/\r?\n(?=\[)/u).find((block) => block.startsWith('[tasks.validate]'));
  const run = section?.match(/^run\s*=\s*(\[[\s\S]*?\])/mu)?.[1] ?? '';
  const commands = [...run.matchAll(/"mise run ([\w:-]+)"/gu)].map((match) => match[1]);
  expect(commands).toEqual(['format:check', 'typecheck', 'lint', 'test', 'docs', 'commitlint']);
});

it('requires real quality commands and explicit commit-range selection in read-only CI', async () => {
  const ci = await readFile(new URL('./.github/workflows/ci.yml', import.meta.url), 'utf8');
  for (const command of [
    'pnpm run format:check',
    'pnpm run typecheck',
    'pnpm run lint',
    'pnpm test',
    'pnpm run docs',
    'pnpm run commitlint',
  ]) {
    expect(ci).toContain(command);
  }
  expect(ci).toContain('fetch-depth: 0');
  expect(ci).toContain('COMMITLINT_FROM:');
  expect(ci).toContain('github.event.pull_request.base.sha');
  expect(ci).toContain('COMMITLINT_TO:');
  expect(ci).toContain('github.event.pull_request.head.sha');
  expect(ci).toContain('pull_request: {}');
  expect(ci).toContain('contents: read');
  expect(ci).toContain('persist-credentials: false');
});
