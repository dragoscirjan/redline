import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execaSync } from 'execa';
import { describe, expect, it } from 'vitest';

const formatter = fileURLToPath(new URL('./normalize-diagram-svg.mjs', import.meta.url));
const significant =
  '<metadata id="archify-software-notices">NOTICE  \nLicense\t \n</metadata>\n' +
  '<title>Title  \n</title>\n<desc>Description\t \n</desc>\n';
const text = '<text xml:space="preserve">Text  \n<tspan>More\t \n</tspan></text>\n';
const original =
  '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg">\n' +
  significant +
  '<style>\n.node { \t\n  fill: red;\t \n}\n \t\n</style>\n<g>\n  \t\n' +
  text +
  '</g>\n</svg>\n';
const expected =
  '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg">\n' +
  significant +
  '<style>\n.node {\n  fill: red;\n}\n\n</style>\n<g>\n\n' +
  text +
  '</g>\n</svg>\n';

function normalize(file: string): number | undefined {
  return execaSync(process.execPath, [formatter, file], {
    cwd: tmpdir(),
    reject: false,
    timeout: 5000,
    maxBuffer: 64 * 1024,
    shell: false,
    extendEnv: false,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  }).exitCode;
}

async function fixture(input: string, check: (file: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'redline-svg-format-'));
  const file = join(directory, 'export.svg');
  try {
    await writeFile(file, input);
    await check(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('diagram export whitespace', () => {
  it('cleans only CSS and blank indentation while preserving significant bytes', async () => {
    await fixture(original, async (file) => {
      expect(normalize(file)).toBe(0);
      expect(await readFile(file, 'utf8')).toBe(expected);
    });
  });

  it('is idempotent', async () => {
    await fixture(expected, async (file) => {
      expect(normalize(file)).toBe(0);
      expect(normalize(file)).toBe(0);
      expect(await readFile(file, 'utf8')).toBe(expected);
    });
  });

  it('rejects unrelated input without overwriting it', async () => {
    const input = '<svg><text>Not an Archify export</text></svg>\n';
    await fixture(input, async (file) => {
      expect(normalize(file)).not.toBe(0);
      expect(await readFile(file, 'utf8')).toBe(input);
    });
  });
});
