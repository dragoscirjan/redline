import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface SourceReference {
  readonly path: string;
  readonly line: number;
  readonly end_line?: number;
}
interface DiagramNode {
  readonly label: string;
  readonly sources: readonly SourceReference[];
}
interface DiagramSpecification {
  readonly diagram_type: string;
  readonly meta: {
    readonly title: string;
    readonly output: string;
    readonly quality_profile: string;
    readonly repository: { readonly url: string; readonly revision: string; readonly link_mode: string };
  };
  readonly components?: readonly DiagramNode[];
  readonly participants?: readonly DiagramNode[];
  readonly types?: readonly DiagramNode[];
}

const project = fileURLToPath(new URL('../../', import.meta.url));
const cases = [
  { slug: 'scaffold-overview', type: 'architecture' },
  { slug: 'git-capture-sequence', type: 'sequence' },
  { slug: 'review-collaboration', type: 'class' },
];
const sourceLines = new Map<string, number>();
const read = (path: string): string => readFileSync(join(project, path), 'utf8');
const escapeXml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Archify verifies the historical pin during generation. CI only reads current
// paths and ranges, so shallow checkouts need no fetch or browser installation.
function currentLineCount(path: string): number {
  const cached = sourceLines.get(path);
  if (cached !== undefined) return cached;
  // Specifications retain historical pinned paths; the module explanation moved with the user-first site.
  const currentPath = path === 'docs/capture.md' ? 'docs/contributing/capture.md' : path;
  const count = read(currentPath).replace(/\n$/u, '').split(/\r?\n/u).length;
  sourceLines.set(path, count);
  return count;
}

describe('source-backed documentation diagrams', () => {
  it.each(cases)('keeps $slug portable with an explicit pin and valid source paths', ({ slug, type }) => {
    // Generated authoring inputs are committed fixtures, not runtime configuration.
    const text = read('docs/diagrams/' + slug + '.json');
    const specification: DiagramSpecification = JSON.parse(text);
    expect(specification.diagram_type).toBe(type);
    expect(specification.meta.quality_profile).toBe('showcase');
    expect(specification.meta.output).toMatch(/^\.archify\/[^\\]+\.html$/u);
    expect(text).not.toMatch(/\/home\/|file:\/\//u);
    expect(specification.meta.repository.url).toBe('git@github.com:dragoscirjan/redline.git');
    expect(specification.meta.repository.link_mode).toBe('local-only');
    const revision = specification.meta.repository.revision;
    expect(revision).toMatch(/^[a-f0-9]{40}$/u);
    const nodes = specification.components ?? specification.participants ?? specification.types ?? [];
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.sources.length).toBeGreaterThan(0);
      for (const source of node.sources) {
        expect(source.path).toMatch(/^(?:src|bin|docs)\//u);
        expect(posix.normalize(source.path)).toBe(source.path);
        expect(source.line).toBeGreaterThan(0);
        expect(source.end_line ?? source.line).toBeGreaterThanOrEqual(source.line);
        expect(source.end_line ?? source.line).toBeLessThanOrEqual(currentLineCount(source.path));
      }
    }
  });

  it.each(cases)('ships $slug as an accessible, script-free SVG with its notices', ({ slug }) => {
    const specification: DiagramSpecification = JSON.parse(read('docs/diagrams/' + slug + '.json'));
    const svg = read('docs/public/diagrams/' + slug + '.svg');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('lang="en"');
    expect(svg).toContain('<title id="archify-diagram-title">' + escapeXml(specification.meta.title) + '</title>');
    expect(svg).toContain('id="archify-software-notices"');
    expect(svg).not.toMatch(/<(?:script|iframe|foreignObject)\b|\/home\/|file:\/\//iu);
    expect(svg).not.toMatch(/(?:href|src)=["']https?:\/\//iu);
    expect(svg).not.toMatch(/[ \t]+$/mu);
  });

  it('places diagrams beside their explanations without a separate gallery page', () => {
    const architecture = read('docs/contributing/architecture.md');
    const capture = read('docs/contributing/capture.md');
    expect(architecture).toContain('/diagrams/scaffold-overview.svg');
    expect(architecture).toContain('/diagrams/review-collaboration.svg');
    expect(capture).toContain('/diagrams/git-capture-sequence.svg');
    expect(architecture).toContain('## Diagram sources and regeneration');
    expect(read('docs/.vitepress/config.ts')).not.toContain('/visual-guide');
    expect(read('README.md')).not.toContain('docs/visual-guide.md');
    expect(existsSync(join(project, 'docs/visual-guide.md'))).toBe(false);
  });
});
