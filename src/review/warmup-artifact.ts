import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, realpath, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CapturedRevision } from '../revision-source/types.ts';
import { parseWarmupReport, type WarmupReport } from './warmup-report.ts';

function within(root: string, path: string): boolean {
  const child = relative(root, path);
  return child === '' || (child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child));
}
function identity(report: WarmupReport, capture: CapturedRevision): void {
  const expected = capture.contextSnapshot;
  if (
    expected === undefined ||
    report.identity.repository !== expected.repository ||
    report.identity.base !== expected.base ||
    report.identity.head !== expected.head ||
    report.identity.sourceDirectory !== capture.sourceDirectory
  )
    throw new Error('Warmup artifact identity mismatch');
}
async function directory(capture: CapturedRevision): Promise<string> {
  const destination = resolve(capture.reviewDirectory);
  if (
    !isAbsolute(capture.reviewDirectory) ||
    !isAbsolute(capture.sourceDirectory) ||
    within(await realpath(capture.sourceDirectory), destination) ||
    (capture.repositoryDirectory !== undefined && within(await realpath(capture.repositoryDirectory), destination)) ||
    !(await lstat(destination)).isDirectory() ||
    (await realpath(destination)) !== destination
  )
    throw new Error('Unsafe warmup artifact directory');
  return destination;
}
/** Atomic, create-only publication of a bounded core artifact. No model-selected paths or overwrites. */
export async function writeWarmupReport(capture: CapturedRevision, value: unknown, signal: AbortSignal): Promise<void> {
  const report = parseWarmupReport(value);
  identity(report, capture);
  const destination = await directory(capture);
  signal.throwIfAborted();
  const payload = JSON.stringify(report) + '\n';
  if (Buffer.byteLength(payload) > 131072) throw new Error('Invalid warmup artifact size');
  const temporary = join(destination, `.warmup-${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await writeFile(handle, payload, { signal });
    signal.throwIfAborted();
    await link(temporary, join(destination, 'warmup.json'));
  } finally {
    try {
      await handle.close();
    } finally {
      await unlink(temporary);
    }
  }
}
export async function readWarmupReport(capture: CapturedRevision): Promise<WarmupReport> {
  const destination = await directory(capture);
  const handle = await open(
    join(destination, 'warmup.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 131072) throw new Error('Invalid warmup artifact size');
    const buffer = Buffer.alloc(131073);
    let bytes = 0;
    while (bytes < buffer.length) {
      const { bytesRead } = await handle.read(buffer, bytes, buffer.length - bytes, bytes);
      if (bytesRead === 0) break;
      bytes += bytesRead;
    }
    if (bytes > 131072) throw new Error('Invalid warmup artifact size');
    const report = parseWarmupReport(JSON.parse(buffer.subarray(0, bytes).toString('utf8')));
    identity(report, capture);
    return report;
  } finally {
    await handle.close();
  }
}
