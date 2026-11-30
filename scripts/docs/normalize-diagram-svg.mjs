/** Normalize export layout whitespace without changing SVG text or notices. */
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';

const [file, ...extra] = process.argv.slice(2);
if (!file || extra.length > 0) throw new Error('Usage: node scripts/docs/normalize-diagram-svg.mjs <export.svg>');
if (!lstatSync(file).isFile()) throw new Error('Expected a regular Archify SVG export');
const svg = readFileSync(file, 'utf8');
if (!/^(?:<\?xml[^>]*\?>\s*)?<svg\b/u.test(svg) || !svg.includes('id="archify-software-notices"')) {
  throw new Error('Expected an Archify SVG export with its software notices');
}

function normalizeLayout(fragment) {
  return fragment
    .replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gu,
      (_match, open, css, close) => open + css.replace(/[ \t]+$/gmu, '') + close,
    )
    .replace(/^[ \t]+$/gmu, '');
}

// Preserve complete significant blocks byte-for-byte, including nested tspans.
let normalized = '';
let offset = 0;
for (const block of svg.matchAll(/<(metadata|title|desc|text)\b[^>]*>[\s\S]*?<\/\1>/gu)) {
  normalized += normalizeLayout(svg.slice(offset, block.index)) + block[0];
  offset = block.index + block[0].length;
}
normalized += normalizeLayout(svg.slice(offset));
if (normalized !== svg) writeFileSync(file, normalized);
