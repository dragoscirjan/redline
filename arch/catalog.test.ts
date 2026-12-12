import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = join(root, 'architecture');
const revision = '95b4c2d30a4f1211aff79074358dda4201be4960';
const read = (path: string): string => readFileSync(path, 'utf8');
const pages = readdirSync(site, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !entry.parentPath.includes('.vitepress'))
  .map((entry) => join(entry.parentPath, entry.name));

function fragment(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s-]/gu, '')
    .replace(/\s+/gu, '-');
}

it('connects the approved catalog to every page, source reference and local diagram', () => {
  const expected = [
    'C01',
    'O01',
    'H01',
    'H02',
    'H03',
    'H04',
    'H05',
    'L01',
    'L02',
    'L03',
    'L04',
    'L05',
    'L06',
    'L07',
    'L08',
    'L09',
    'L10',
    'W01',
    'W02',
    'W03',
    'R01',
    'R02',
    'R03',
    'R04',
    'R05',
  ];
  expect(pages).toHaveLength(expected.length);
  expect(pages.map((path) => /^docId: (\w+)$/mu.exec(read(path))?.[1]).sort()).toEqual(expected.sort());
  const catalog = read(join(site, 'index.md'));
  expect(catalog).toContain('## Diagram maintenance');
  expect(catalog).toContain('/architecture/diagrams/local-review.json');
  for (const path of pages.filter((path) => !path.endsWith('/index.md')))
    expect(catalog).toContain(path.slice(site.length + 1));
  for (const path of pages) {
    const text = read(path);
    const updatedRevisions: Readonly<Record<string, string>> = {
      'lld/startup.md': '94ab8fc87e14a15e27388b25c4b9fdbe86ea7ce4',
      'hld/context.md': 'e26781a1a31ca28a94f014f2df3b4ec2897b567e',
      'lld/warmup.md': 'e26781a1a31ca28a94f014f2df3b4ec2897b567e',
      'reference/artifacts.md': 'e26781a1a31ca28a94f014f2df3b4ec2897b567e',
      'reference/prompts.md': 'e26781a1a31ca28a94f014f2df3b4ec2897b567e',
    };
    const verifiedRevision = updatedRevisions[path.slice(site.length + 1)] ?? revision;
    expect(/^verified: ["']?([0-9a-f]{40})["']?$/mu.exec(text)?.[1]).toBe(verifiedRevision);
    const targets = [...text.matchAll(/!?\[[^\]]*\]\(([^\s)]+)\)/gu)].map((match) => match[1]!);
    for (const target of targets.filter((target) =>
      target.startsWith('https://github.com/dragoscirjan/redline/blob/'),
    )) {
      const repositoryPath = new URL(target).pathname.split('/').slice(5).join('/');
      expect(read(join(root, repositoryPath)).length).toBeGreaterThan(0);
    }
    for (const target of targets.filter((target) => !target.includes('://'))) {
      const [file = '', hash] = target.split('#');
      const destination = file.startsWith('/diagrams/')
        ? join(site, 'public', file)
        : resolve(dirname(path), file || path);
      const linked = read(destination);
      const headings = [...linked.matchAll(/^#{1,6} (.+)$/gmu)].map((match) => fragment(match[1]!));
      expect(headings).toEqual(expect.arrayContaining(hash === undefined ? [] : [hash]));
    }
  }
});

it('ships source-pinned, accessible diagrams without scripts or machine-local links', () => {
  interface SourceReference {
    readonly path: string;
    readonly line: number;
    readonly end_line: number;
  }
  interface DiagramNode {
    readonly sources: readonly SourceReference[];
  }
  interface Specification {
    readonly meta: { readonly title: string; readonly repository: { readonly revision: string } };
    readonly components?: readonly DiagramNode[];
    readonly participants?: readonly DiagramNode[];
    readonly states?: readonly DiagramNode[];
  }
  for (const slug of ['local-review', 'warmup', 'file-review', 'trust-evidence']) {
    const specification: Specification = JSON.parse(read(join(site, 'diagrams', slug + '.json')));
    expect(specification.meta.repository.revision).toBe(revision);
    const nodes = specification.components ?? specification.participants ?? specification.states ?? [];
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.sources.length).toBeGreaterThan(0);
      for (const source of node.sources) {
        expect(source.path).toMatch(/^src\//u);
        expect(source.line).toBeGreaterThan(0);
        expect(source.end_line).toBeGreaterThanOrEqual(source.line);
        expect(source.end_line).toBeLessThanOrEqual(read(join(root, source.path)).trimEnd().split('\n').length);
      }
    }
    const svg = read(join(site, 'public/diagrams', slug + '.svg'));
    expect(svg).toContain('role="img"');
    expect(svg).toContain('lang="en"');
    expect(svg).toContain(specification.meta.title);
    expect(svg).toContain('id="archify-software-notices"');
    expect(svg).not.toMatch(/<(?:script|iframe|foreignObject)\b|\/home\/|file:\/\//iu);
    expect(svg).not.toMatch(/(?:href|src)=["']https?:\/\//iu);
  }
});
