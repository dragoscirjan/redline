import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';

const project = fileURLToPath(new URL('../', import.meta.url));

async function searchIndex(output: string): Promise<string> {
  const directory = join(output, 'assets/chunks');
  const names = (await readdir(directory)).filter((name) => name.startsWith('@localSearchIndex'));
  expect(names.length).toBeGreaterThan(0);
  return (await Promise.all(names.map((name) => readFile(join(directory, name), 'utf8')))).join('\n');
}

it('builds independent user and engineering websites with separate search and non-root bases', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'redline-sites-'));
  try {
    for (const [site, base] of [
      ['arch', '/engineering/'],
      ['docs', '/users/'],
    ] as const) {
      await execa(
        process.execPath,
        [join(project, 'node_modules/vitepress/bin/vitepress.js'), 'build', site, '--outDir', join(temporary, site)],
        {
          cwd: project,
          env: {
            PATH: process.env.PATH,
            ENGINEERING_BASE: site === 'arch' ? base : undefined,
            DOCS_BASE: site === 'docs' ? base : undefined,
          },
          extendEnv: false,
        },
      );
    }
    const engineering = join(temporary, 'arch');
    const users = join(temporary, 'docs');
    const overview = await readFile(join(engineering, 'overview.html'), 'utf8');
    expect(overview).toContain('Local Git review');
    expect(overview).toContain('/engineering/diagrams/local-review.svg');
    const pilot = await readFile(join(engineering, 'hld/inputs.html'), 'utf8');
    expect(pilot).toContain('Trust and evidence architecture');
    expect(pilot).toContain('/engineering/diagrams/trust-evidence.svg');
    const catalog = await readFile(join(engineering, 'index.html'), 'utf8');
    expect(catalog).toContain(
      'href="https://github.com/dragoscirjan/redline/blob/main/arch/diagrams/local-review.json"',
    );
    expect(await readFile(join(users, 'index.html'), 'utf8')).toContain('/users/assets/');
    const engineeringSearch = await searchIndex(engineering);
    const userSearch = await searchIndex(users);
    expect(engineeringSearch).toContain('/hld/application');
    expect(engineeringSearch).not.toContain('/get-started/first-review');
    expect(userSearch).toContain('/get-started/first-review');
    expect(userSearch).not.toContain('/hld/application');
    expect(userSearch).not.toContain('/contributing/capture');
    const capture = await readFile(join(users, 'contributing/capture.html'), 'utf8');
    expect(capture).toContain('id="capture-lifecycle"');
    expect(capture).toContain('arch/lld/capture.md');
    expect(await readFile(join(users, 'diagrams/git-capture-sequence.svg'), 'utf8')).toContain('<svg');
    const migrations: Readonly<Record<string, readonly string[]>> = {
      capture: [
        'prerequisites-and-privacy',
        'call-the-adapter',
        'capture-lifecycle',
        'select-working-tree-changes',
        'inspect-artifacts',
        'unsupported-inputs-and-modes',
        'bounds-and-failure-behavior',
        'verify-the-implementation',
      ],
      mcp: [
        'approve-access-before-connecting',
        'connect-from-trusted-application-code',
        'discover-and-call-tools',
        'dispatch-captured-source-requests',
        'share-connections-for-the-review',
        'verify-the-module',
        'public-behavior-coverage',
      ],
      'model-drivers': [
        'verify-the-module-without-credentials',
        'construct-an-explicit-binding-and-request',
        'binding-and-capability-rules',
        'openrouter-chat-compatibility',
        'preserve-reasoning-and-structured-output',
        'continue-one-binding-without-losing-native-state',
        'bounds-cancellation-and-failures',
        'configuration-migration-and-remaining-evidence',
      ],
      conversations: [
        'prepare-trusted-inputs',
        'construct-a-conversation',
        'read-the-result-and-failures',
        'reuse-captured-discovery-data',
        'budget-semantics',
        'verify-without-live-services',
      ],
      warmup: [
        'prepare-trusted-inputs',
        'supply-verifiable-tool-results',
        'interpret-the-gate',
        'read-and-display-the-report',
        'verify-without-live-services',
      ],
    };
    for (const [page, anchors] of Object.entries(migrations)) {
      const html = await readFile(join(users, 'contributing', page + '.html'), 'utf8');
      for (const anchor of anchors) expect(html).toContain(`id="${anchor}"`);
      expect(html).toContain('href="https://github.com/dragoscirjan/redline/blob/main/arch/');
      expect(userSearch).not.toContain('/contributing/' + page);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 120_000);
