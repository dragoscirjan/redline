import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { expect, it } from 'vitest';

const project = fileURLToPath(new URL('./', import.meta.url));

it('reports covered and untested active source by default through the Vitest CLI', async () => {
  const root = await mkdtemp(join(tmpdir(), 'redline-coverage-'));
  try {
    for (const directory of ['src', 'archive', 'src.pre-v4', 'dist']) {
      await mkdir(join(root, directory));
    }
    await symlink(join(project, 'node_modules'), join(root, 'node_modules'), 'junction');
    await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    await writeFile(join(root, 'src/covered.ts'), 'export function covered() { return 42; }\n');
    await writeFile(join(root, 'src/uncovered.ts'), 'export function uncovered() { return 7; }\n');
    for (const path of ['archive/archived.ts', 'src.pre-v4/legacy.ts', 'dist/generated.ts', 'src/helper.fixture.ts']) {
      await writeFile(join(root, path), 'export const outsideActiveSource = true;\n');
    }
    await writeFile(
      join(root, 'src/covered.test.ts'),
      [
        "import { expect, it } from 'vitest';",
        "import { covered } from './covered.ts';",
        "it('runs the active source', () => { expect(covered()).toBe(42); });",
        '',
      ].join('\n'),
    );

    const result = await execa(
      process.execPath,
      [
        join(project, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        root,
        '--config',
        join(project, 'vitest.config.ts'),
        '--maxWorkers',
        '1',
      ],
      { cwd: root, timeout: 20_000, maxBuffer: 1024 * 1024 },
    );

    expect(result.stdout).toContain('Coverage report');
    const coverage = result.stdout.slice(result.stdout.indexOf('Coverage report'));
    expect(coverage).toMatch(/(?:^|\n)\s*covered\.ts\s*\|\s*100\s*\|/u);
    expect(coverage).toMatch(/uncovered\.ts\s*\|\s*0\s*\|/u);
    const html = await readFile(join(root, 'coverage/index.html'), 'utf8');
    expect(html).toContain('>covered.ts</a>');
    expect(html).toContain('>uncovered.ts</a>');
    for (const name of ['archived.ts', 'legacy.ts', 'generated.ts', 'helper.fixture.ts', 'covered.test.ts']) {
      expect(coverage).not.toContain(name);
      expect(html).not.toContain(name);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
