import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const project = fileURLToPath(new URL('./', import.meta.url));
const read = (path: string): string => readFileSync(join(project, path), 'utf8');

describe('scaffold delivery boundaries', () => {
  it('allows only active build inputs into the Docker context', () => {
    const rules = read('.dockerignore')
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));
    expect(rules).toEqual([
      '**',
      '!package.json',
      '!pnpm-lock.yaml',
      '!pnpm-workspace.yaml',
      '!tsconfig.json',
      '!tsconfig.build.json',
      '!LICENSE',
      '!src/',
      '!src/**',
      'src/**/*.test.ts',
      'src/**/*.fixture.*',
      '!prompts/',
      '!prompts/v13/',
      '!prompts/v13/*.md',
      '!prompts/v14/',
      '!prompts/v14/*.md',
      '!bin/',
      '!bin/*.mjs',
      '!scripts/',
      '!scripts/build.js',
      '!containers/',
      '!containers/Dockerfile',
    ]);
  });

  it('copies only active files into an unprivileged scaffold image', () => {
    const dockerfile = read('containers/Dockerfile');
    const instructions = dockerfile.split(/\r?\n/u).filter((line) => /^[A-Z]+ /u.test(line));
    expect(instructions.filter((line) => line.startsWith('COPY '))).toEqual([
      'COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.build.json ./',
      'COPY scripts/build.js ./scripts/build.js',
      'COPY src/ ./src/',
      'COPY package.json LICENSE ./',
      'COPY --from=build /build/node_modules/ ./node_modules/',
      'COPY --from=build /build/dist/ ./dist/',
      'COPY bin/ ./bin/',
      'COPY prompts/v13/ ./prompts/v13/',
      'COPY prompts/v14/ ./prompts/v14/',
    ]);
    const images = instructions.filter((line) => line.startsWith('FROM '));
    expect(images).toHaveLength(2);
    for (const image of images) expect(image).toMatch(/^FROM node:24\.[\w.-]+@sha256:[a-f0-9]{64}(?: AS build)?$/u);
    expect(instructions).toContain('USER node');
    expect(instructions).toContain('ENTRYPOINT ["node", "bin/redline.mjs"]');
    expect(instructions).toContain('CMD ["status"]');
    expect(instructions.filter((line) => line.startsWith('RUN '))).toEqual([
      'RUN npm install --global --ignore-scripts pnpm@10.33.0',
      'RUN pnpm install --frozen-lockfile --ignore-scripts',
      'RUN pnpm run build && pnpm prune --prod --ignore-scripts',
      'RUN apt-get update && apt-get install --yes --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*',
    ]);
  });

  it('includes the Git executable and active review policy in the candidate image', () => {
    const dockerfile = read('containers/Dockerfile');
    expect(dockerfile).toMatch(/apt-get install[^\n]*\bgit\b[^\n]*\bca-certificates\b/u);
    expect(dockerfile).toContain('COPY prompts/v13/ ./prompts/v13/');
    expect(dockerfile).toContain('COPY prompts/v14/ ./prompts/v14/');
    expect(read('.dockerignore')).toContain('!prompts/v13/*.md');
    expect(read('.dockerignore')).toContain('!prompts/v14/*.md');
  });

  it('enables scaffold CI without review or publication automation', () => {
    expect(readdirSync(join(project, '.github/workflows')).sort()).toEqual(['ci.yml']);
    const workflow = read('.github/workflows/ci.yml');
    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('bun-version: 1.4.4');
    expect(workflow).toContain('uses: ./.github/actions/install-dependencies');
    for (const command of ['pnpm run typecheck', 'pnpm test', 'pnpm run docs', 'pnpm run build']) {
      expect(workflow).toContain(command);
    }
    expect(workflow).not.toMatch(
      /pull_request_target|secrets\.|secrets:|github\.token|GITHUB_TOKEN|write-all|id-token:|packages:|contents: write|publish|harness-matrix|benchmark:|\.\/github/iu,
    );
    expect(workflow).toContain('timeout-minutes: 20');
    expect(workflow).toContain(
      [
        'pnpm run format:check',
        'pnpm run typecheck',
        'pnpm run lint',
        'pnpm test',
        'pnpm run docs',
        'pnpm run commitlint',
      ].join('\n          '),
    );
    const remoteActions = [...workflow.matchAll(/uses: ([^\s]+)(?:\s|$)/gu)]
      .map((match) => match[1])
      .filter((action) => action !== undefined && !action.startsWith('./'));
    expect(remoteActions).toHaveLength(3);
    for (const action of remoteActions) expect(action).toMatch(/^[\w./-]+@[a-f0-9]{40}$/u);
  });
});
