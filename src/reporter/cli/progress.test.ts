import { clearLine, cursorTo, moveCursor } from 'node:readline';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import stringWidth from 'string-width';
import { afterEach, expect, it, vi } from 'vitest';
import { createCliProgress } from './progress.ts';

// Model a terminal stream at the external I/O boundary, not the spinner implementation.
function terminalStream(output: string[], columns = 80) {
  const stream = new PassThrough();
  stream.on('data', (chunk) => output.push(String(chunk)));
  return Object.assign(stream, {
    isTTY: true,
    columns,
    cursorTo: (column: number) => cursorTo(stream, column),
    moveCursor: (x: number, y: number) => moveCursor(stream, x, y),
    clearLine: (direction: -1 | 0 | 1) => clearLine(stream, direction),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('renders a compact status strip under actual active filenames without a scrolling file feed', () => {
  vi.useFakeTimers();
  const output: string[] = [];
  const stream = terminalStream(output);
  const progress = createCliProgress({ isTTY: true, color: true, columns: 80, stream });
  progress.event({
    kind: 'plan',
    files: [
      { fileId: '1', path: 'src/clean.ts' },
      { fileId: '2', path: 'src/problem.ts' },
      { fileId: '3', path: 'src/omitted.ts' },
    ],
  });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file-start', fileId: '1', path: 'src/clean.ts' });
  expect(stripVTControlCharacters(output.join(''))).toContain('Reviewing src/clean.ts');
  progress.event({ kind: 'file', fileId: '1', path: 'src/clean.ts', outcome: 'clean' });
  progress.event({ kind: 'file-start', fileId: '2', path: 'src/problem.ts' });
  progress.event({ kind: 'file-start', fileId: '3', path: 'src/omitted.ts' });
  expect(stripVTControlCharacters(output.join(''))).toContain('Reviewing src/omitted.ts (+1 active)');
  progress.event({ kind: 'file', fileId: '2', path: 'src/problem.ts', outcome: 'findings' });
  progress.event({ kind: 'file', fileId: '3', path: 'src/omitted.ts', outcome: 'omitted' });
  const frame = stripVTControlCharacters(output.join(''));
  expect(frame).toContain('3/3 processed');
  expect(frame).toContain('●●●');
  expect(frame).not.toContain('• clean');
  expect(frame).not.toContain('• findings');
  expect(frame).not.toContain('• omitted');
  progress.finish('incomplete');
  expect(vi.getTimerCount()).toBe(0);
});

it('redacts selected credentials and removes terminal commands and forged path lines', () => {
  const output: string[] = [];
  const progress = createCliProgress(
    { isTTY: true, stream: terminalStream(output) },
    { model: 'synthetic-selected-token' },
  );
  const file = { fileId: '1', path: 'src/\u001b[31msynthetic-selected-token\n\u202ehide.ts' };
  progress.event({ kind: 'plan', files: [file] });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file-start', ...file });
  expect(stripVTControlCharacters(output.join(''))).toContain('Reviewing src/[REDACTED]  hide.ts');
  expect(output.join('')).not.toContain('synthetic-selected-token');
  expect(output.join('')).not.toContain('\u202e');
  progress.event({ kind: 'file', ...file, outcome: 'omitted' });
  progress.finish('incomplete');
});

it.each([1, 8, 24])('keeps animated rows inside a %s-cell terminal without splitting graphemes', (columns) => {
  vi.useFakeTimers();
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: true, columns, stream: terminalStream(output, columns) });
  const file = { fileId: '1', path: '日本/👨‍👩‍👧‍👦/e\u0301/long-path.ts' };
  progress.event({ kind: 'plan', files: [file] });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file-start', ...file });
  progress.event({ kind: 'file', ...file, outcome: 'clean' });
  progress.finish('completed');
  for (const text of output) {
    for (const line of stripVTControlCharacters(text).split(/[\r\n]/u))
      expect(stringWidth(line)).toBeLessThanOrEqual(Math.max(1, columns - 1));
  }
  expect(output.join('')).not.toContain('\ufffd');
});

it('bounds large status strips, handles resize, and does not double-count completed files', () => {
  vi.useFakeTimers();
  const output: string[] = [];
  const stream = terminalStream(output);
  const existingResize = vi.fn();
  stream.on('resize', existingResize);
  const progress = createCliProgress({
    isTTY: true,
    color: true,
    get columns() {
      return stream.columns;
    },
    stream,
  });
  const files = Array.from({ length: 2000 }, (_, index) => ({ fileId: String(index), path: `src/file-${index}.ts` }));
  progress.event({ kind: 'plan', files });
  progress.event({ kind: 'phase', phase: 'review' });
  const file = files[1999];
  if (file === undefined) throw new Error('Missing fixture file');
  progress.event({ kind: 'file-start', ...file });
  progress.event({ kind: 'file', ...file, outcome: 'omitted' });
  progress.event({ kind: 'file', ...file, outcome: 'omitted' });
  expect(stripVTControlCharacters(output.join(''))).toContain('1/2000 processed');
  expect(stripVTControlCharacters(output.join(''))).toContain('…');
  output.length = 0;
  stream.columns = 24;
  stream.emit('resize');
  for (const chunk of output)
    for (const row of stripVTControlCharacters(chunk).split(/[\r\n]/u))
      expect(stringWidth(row)).toBeLessThanOrEqual(23);
  stream.columns = 1;
  stream.emit('resize');
  expect(vi.getTimerCount()).toBe(0);
  stream.columns = 80;
  stream.emit('resize');
  expect(vi.getTimerCount()).toBe(1);
  progress.finish('cancelled');
  expect(stream.listeners('resize')).toEqual([existingResize]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['start', 'tick', 'finish'] as const)('stops safely when progress output fails at %s', (failure) => {
  vi.useFakeTimers();
  let fail = failure === 'start';
  const stream = terminalStream([]);
  vi.spyOn(stream, 'write').mockImplementation(() => {
    if (fail) throw new Error('closed output');
    return true;
  });
  const progress = createCliProgress({ isTTY: true, stream });
  expect(() => progress.event({ kind: 'phase', phase: 'review' })).not.toThrow();
  fail = failure !== 'start';
  expect(() => {
    if (failure === 'tick') vi.advanceTimersByTime(80);
  }).not.toThrow();
  expect(() => progress.finish('failed')).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
  expect(stream.listenerCount('error')).toBe(0);
});

it.each([
  { isTTY: true, color: true, colored: true },
  { isTTY: true, color: false, colored: false },
  { isTTY: false, color: true, colored: false },
])('uses semantic progress colors only when enabled on a TTY: $isTTY/$color', ({ isTTY, color, colored }) => {
  vi.useFakeTimers();
  const output: string[] = [];
  const progress = createCliProgress({ isTTY, color, stream: terminalStream(output) });
  progress.event({
    kind: 'plan',
    files: [
      { fileId: '1', path: 'clean.ts' },
      { fileId: '2', path: 'finding.ts' },
      { fileId: '3', path: 'omitted.ts' },
    ],
  });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file', fileId: '1', path: 'clean.ts', outcome: 'clean' });
  progress.event({ kind: 'file', fileId: '2', path: 'finding.ts', outcome: 'findings' });
  progress.event({ kind: 'file', fileId: '3', path: 'omitted.ts', outcome: 'omitted' });
  progress.finish('incomplete');
  const text = output.join('');
  expect(
    text
      .split('\u001b')
      .slice(1)
      .some((part) => /^\[[\d;]*m/u.test(part)),
  ).toBe(colored);
  expect(text.includes('\u001b[32m')).toBe(colored);
  expect(text.includes('\u001b[31m')).toBe(colored);
  expect(text.includes('\u001b[33m')).toBe(colored);
  expect(stripVTControlCharacters(text)).not.toContain('clean.ts');
  expect(stripVTControlCharacters(text)).not.toContain('finding.ts');
  expect(stripVTControlCharacters(text)).not.toContain('omitted.ts');
  expect(vi.getTimerCount()).toBe(0);
});

it('releases spinner resources on stream errors without removing other stream listeners', () => {
  vi.useFakeTimers();
  const output: string[] = [];
  const stream = terminalStream(output);
  const existing = vi.fn();
  stream.on('error', existing);
  const write = stream.write;
  const progress = createCliProgress({ isTTY: true, stream });
  progress.event({ kind: 'phase', phase: 'review' });
  stream.emit('error', new Error('closed destination'));
  progress.finish('failed');
  expect(vi.getTimerCount()).toBe(0);
  expect(stream.write).toBe(write);
  expect(stream.listeners('error')).toEqual([existing]);
  expect(existing).toHaveBeenCalledOnce();
  const stopped = output.join('');
  vi.advanceTimersByTime(1000);
  progress.event({ kind: 'phase', phase: 'artifacts' });
  expect(output.join('')).toBe(stopped);
});

it('renders only plain lifecycle lines without animation or a per-file feed', () => {
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: false, stream: terminalStream(output) });
  const file = { fileId: '1', path: 'src/run.ts' };
  progress.event({ kind: 'phase', phase: 'capture' });
  progress.event({ kind: 'plan', files: [file] });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file-start', ...file });
  progress.event({ kind: 'file', ...file, outcome: 'clean' });
  progress.finish('completed');
  expect(output.join('')).toBe(
    'Progress: Capturing Git changes.\nProgress: Reviewing files.\nProgress: Review completed.\n',
  );
});

it.each(['completed', 'failed', 'cancelled', 'incomplete', 'deadline-exhausted'] as const)(
  'animates interactive progress and stops rendering after %s',
  (status) => {
    vi.useFakeTimers();
    const output: string[] = [];
    const stream = terminalStream(output);
    const write = stream.write;
    const progress = createCliProgress({ isTTY: true, columns: 80, stream });
    const file = { fileId: '1', path: 'src/run.ts' };
    progress.event({ kind: 'plan', files: [file] });
    progress.event({ kind: 'phase', phase: 'review' });
    expect(stripVTControlCharacters(output.join(''))).toMatch(/[\u2800-\u28ff] Reviewing files/u);
    const firstFrame = output.join('');
    vi.advanceTimersByTime(80);
    expect(output.join('').length).toBeGreaterThan(firstFrame.length);
    progress.event({ kind: 'file-start', ...file });
    progress.event({ kind: 'file', ...file, outcome: 'findings' });
    expect(stripVTControlCharacters(output.join(''))).toContain('1/1 processed');
    expect(output.join('')).not.toContain('• findings src/run.ts\n');
    progress.finish(status);
    expect(output.join('')).toContain(`Progress: Review ${status}.\n`);
    expect(vi.getTimerCount()).toBe(0);
    expect(stream.listenerCount('error')).toBe(0);
    expect(stream.write).toBe(write);
    const finished = output.join('');
    progress.finish(status);
    progress.event({ kind: 'phase', phase: 'artifacts' });
    vi.advanceTimersByTime(1000);
    expect(output.join('')).toBe(finished);
  },
);
