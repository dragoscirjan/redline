/** Build the Node distribution without changing source imports or installing tools. */
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execaSync } from 'execa';

const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv.length > 3) throw new Error('Usage: node scripts/build.js [output-directory]');
const output = resolve(root, process.argv[2] ?? 'dist');
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));
const result = execaSync(
  process.execPath,
  [compiler, '-p', join(root, 'tsconfig.build.json'), '--outDir', output, '--listEmittedFiles'],
  {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    reject: false,
    preferLocal: false,
    shell: false,
    verbose: 'none',
  },
);
if (result.failed) {
  process.stdout.write(result.stdout);
  if (result.exitCode === undefined) {
    const code = ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC'].find((value) => value === result.code);
    const reason = result.signal === undefined ? 'failed to start' : 'terminated before completion';
    process.stderr.write(`redline build: compiler process ${reason}${code === undefined ? '' : ` (${code})`}\n`);
  }
  process.exitCode = result.exitCode ?? 1;
} else {
  const emitted = new Set(
    result.stdout
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('TSFILE: '))
      .map((line) => resolve(line.slice(8))),
  );
  const stale = readdirSync(output, { recursive: true, withFileTypes: true }).some(
    (entry) =>
      entry.name.endsWith('.js') && !entry.isDirectory() && !emitted.has(resolve(entry.parentPath, entry.name)),
  );
  if (stale) {
    process.stderr.write(
      'redline build: stale JavaScript in output; preserve or remove it explicitly before packing\n',
    );
    process.exitCode = 1;
  }
}
