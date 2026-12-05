import { stripVTControlCharacters } from 'node:util';
import stringWidth from 'string-width';
import { afterEach, expect, it, vi } from 'vitest';
import { createCliProgress } from './progress.ts';

// Time is an external boundary; review work itself is never mocked here.
afterEach(() => vi.useRealTimers());

it('redacts selected credentials and removes terminal commands and forged path lines', () => {
  const output: string[] = [];
  const progress = createCliProgress(
    { isTTY: false, write: (text) => output.push(text) },
    { model: 'synthetic-selected-token' },
  );
  progress.event({ kind: 'file', path: 'src/\u001b[31msynthetic-selected-token\n\u202ehide.ts', outcome: 'omitted' });
  progress.finish('incomplete');
  expect(output.join('')).toBe('- omitted src/[REDACTED]  hide.ts\nProgress: Review incomplete.\n');
});

it.each([1, 8, 24])('keeps animated rows inside a %s-cell terminal without splitting graphemes', (columns) => {
  vi.useFakeTimers();
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: true, columns, write: (text) => output.push(text) });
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
  const progress = createCliProgress({
    isTTY: true,
    write: () => {
      if (fail) throw new Error('closed output');
    },
  });
  expect(() => progress.event({ kind: 'phase', phase: 'review' })).not.toThrow();
  fail = failure !== 'start';
  expect(() => {
    if (failure === 'tick') vi.advanceTimersByTime(80);
  }).not.toThrow();
  expect(() => progress.finish('failed')).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
});

it('renders plain lifecycle and per-file event lines without animation', () => {
  const output: string[] = [];
  const progress = createCliProgress({ isTTY: false, write: (text) => output.push(text) });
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
    const progress = createCliProgress({ isTTY: true, columns: 80, write: (text) => output.push(text) });
    progress.event({ kind: 'phase', phase: 'review' });
    expect(output.join('')).toContain('\r| Reviewing files');
    vi.advanceTimersByTime(80);
    expect(output.join('')).toContain('\r/ Reviewing files');
    progress.event({ kind: 'file', path: 'src/run.ts', outcome: 'findings' });
    expect(output.join('')).toContain('• findings src/run.ts\n');
    progress.finish(status);
    expect(output.join('')).toContain(`Progress: Review ${status}.\n`);
    expect(vi.getTimerCount()).toBe(0);
    const finished = output.join('');
    progress.finish(status);
    progress.event({ kind: 'phase', phase: 'artifacts' });
    vi.advanceTimersByTime(1000);
    expect(output.join('')).toBe(finished);
  },
);
