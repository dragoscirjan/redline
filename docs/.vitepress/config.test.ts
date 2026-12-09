import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from './config.ts';

const readPage = (path: string): string => readFileSync(fileURLToPath(new URL('../' + path, import.meta.url)), 'utf8');

describe('documentation reading paths', () => {
  it('takes a new reader from installation through configuration and first review to results', () => {
    expect(config.themeConfig?.nav).toEqual([
      { text: 'Get started', link: '/get-started/' },
      { text: 'Guides', link: '/guides/' },
      { text: 'Reference', link: '/reference/' },
    ]);
    expect(config.themeConfig?.sidebar).toMatchObject({
      '/': expect.arrayContaining([
        expect.objectContaining({
          text: 'Get started',
          items: [
            expect.objectContaining({ link: '/get-started/' }),
            expect.objectContaining({ link: '/get-started/configuration' }),
            expect.objectContaining({ link: '/get-started/first-review' }),
            expect.objectContaining({ link: '/guides/results' }),
          ],
        }),
      ]),
    });
    expect(readPage('index.md')).toContain('link: /get-started/');
    expect(readPage('get-started/index.md')).toContain('(./configuration.md)');
    expect(readPage('get-started/configuration.md')).toContain('(./first-review.md)');
    expect(readPage('get-started/first-review.md')).toContain('(../guides/results.md)');
    expect(readPage('get-started/first-review.md')).toContain('link: /guides/results');
  });

  it('uses the installed public commands throughout ordinary review journeys', () => {
    for (const page of ['index.md', 'get-started/first-review.md', 'guides/select-changes.md']) {
      const content = readPage(page);
      expect(content).toContain('redline review \\\n');
      expect(content).not.toMatch(/node_modules|redline-candidate|\$candidate/u);
    }
    expect(readPage('get-started/index.md')).toContain('npm install --global @dragoscirjan/redline');
    expect(readPage('get-started/index.md')).toContain('Next-release documentation');
    expect(readPage('get-started/index.md')).not.toMatch(/\.tgz|node_modules|\$candidate/u);
    expect(readPage('get-started/index.md')).toContain('redline status --json');
  });

  it('keeps implementation pages out of user navigation and local search', () => {
    expect(config.themeConfig?.search).toEqual({ provider: 'local' });
    const sidebar = config.themeConfig?.sidebar;
    if (sidebar === undefined || typeof sidebar !== 'object' || Array.isArray(sidebar))
      throw new Error('Expected separate user and contributor sidebars');
    expect(JSON.stringify(sidebar['/'])).not.toMatch(/contributing|architecture|model-drivers|runtime-contracts/u);
    expect(JSON.stringify(sidebar['/contributing/'])).toContain('/contributing/capture');
    expect(config.themeConfig?.footer?.message).toContain('contributing/');
    const contributorRoot = fileURLToPath(new URL('../contributing/', import.meta.url));
    const contributorPages = readdirSync(contributorRoot, { recursive: true }).filter(
      (path): path is string => typeof path === 'string' && path.endsWith('.md'),
    );
    expect(contributorPages).toContain('index.md');
    for (const page of contributorPages)
      expect(readPage('contributing/' + page)).toMatch(/^---\n(?:[^\n]*\n)*?search: false\n/u);
    for (const page of [
      'architecture',
      'capture',
      'conversations',
      'mcp',
      'model-drivers',
      'warmup',
      'quality',
      'cli-docker-candidate',
      'runtime-contracts',
      'local-review-contract',
      'replay-publication-contract',
    ]) {
      const pointer = readPage(page + '.md');
      expect(pointer).toMatch(/^---\n(?:[^\n]*\n)*?search: false\n/u);
      expect(pointer).toContain('sidebar: false');
      expect(pointer).toContain('./contributing/');
    }
  });
});
