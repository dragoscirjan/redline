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

it('redacts selected credentials and removes terminal commands and forged path lines', () => {
  const output: string[] = [];
  const progress = createCliProgress(
    { isTTY: false, stream: terminalStream(output) },
    { model: 'synthetic-selected-token' },
  );
  progress.event({ kind: 'file', path: 'src/\u001b[31msynthetic-selected-token\n\u202ehide.ts', outcome: 'omitted' });
  progress.finish('incomplete');
  expect(output.join('')).toBe('- omitted src/[REDACTED]  hide.ts\nProgress: Review incomplete.\n');
});

it.each([1, 8, 24])('keeps animated rows inside a %s-cell terminal without splitting graphemes', (columns) => {
  vi.useFakeTimers();
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: true, columns, stream: terminalStream(output, columns) });
  progress.event({ kind: 'phase', phase: 'warmup' });
  progress.event({ kind: 'file', path: '日本/👨‍👩‍👧‍👦/e\u0301/long-path.ts', outcome: 'clean' });
  progress.finish('completed');
  for (const text of output) {
    for (const line of stripVTControlCharacters(text).split(/[\r\n]/u))
      expect(stringWidth(line)).toBeLessThanOrEqual(Math.max(1, columns - 1));
  }
  expect(output.join('')).not.toContain('\ufffd');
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
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file', path: 'clean.ts', outcome: 'clean' });
  progress.event({ kind: 'file', path: 'finding.ts', outcome: 'findings' });
  progress.event({ kind: 'file', path: 'omitted.ts', outcome: 'omitted' });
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
  expect(stripVTControlCharacters(text)).toContain('clean clean.ts');
  expect(stripVTControlCharacters(text)).toContain('findings finding.ts');
  expect(stripVTControlCharacters(text)).toContain('omitted omitted.ts');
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

it('renders plain lifecycle and per-file event lines without animation', () => {
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: false, stream: terminalStream(output) });
  progress.event({ kind: 'phase', phase: 'capture' });
  progress.event({ kind: 'phase', phase: 'review' });
  progress.event({ kind: 'file', path: 'src/run.ts', outcome: 'clean' });
  progress.finish('completed');
  expect(output.join('')).toBe(
    'Progress: Capturing Git changes.\nProgress: Reviewing files.\n- clean src/run.ts\nProgress: Review completed.\n',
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
    progress.event({ kind: 'phase', phase: 'review' });
    expect(stripVTControlCharacters(output.join(''))).toMatch(/[\u2800-\u28ff] Reviewing files/u);
    const firstFrame = output.join('');
    vi.advanceTimersByTime(80);
    expect(output.join('').length).toBeGreaterThan(firstFrame.length);
    progress.event({ kind: 'file', path: 'src/run.ts', outcome: 'findings' });
    expect(output.join('')).toContain('• findings src/run.ts\n');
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
