import { Effect } from 'effect';
import { expect, it, vi } from 'vitest';
import { claims, warmupFixture } from '../../application/warmup.fixture.ts';
import { formatWarmupReport, withWarmupProgress } from './warmup.ts';

it('uses plain lifecycle progress without terminal escapes in redirected output', async () => {
  let output = '';
  const result = await Effect.runPromise(
    withWarmupProgress(Effect.succeed('diagnostic'), {
      isTTY: false,
      write: (text) => {
        output += text;
      },
    }),
  );
  expect(result).toBe('diagnostic');
  expect(output).toBe('Warmup started.\nWarmup finished.\n');
});

it('clears and stops its interactive spinner when execution is cancelled', async () => {
  vi.useFakeTimers();
  try {
    let output = '';
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const controller = new AbortController();
    const result = Effect.runPromise(
      withWarmupProgress(Effect.sync(started).pipe(Effect.andThen(Effect.never)), {
        isTTY: true,
        write: (text) => {
          output += text;
        },
      }),
      { signal: controller.signal },
    );
    const failure = result.then(
      () => undefined,
      (error: unknown) => error,
    );
    await running;
    await vi.advanceTimersByTimeAsync(160);
    expect(output).toContain('\r');
    controller.abort();
    expect(await failure).toBeInstanceOf(Error);
    expect(output).toContain('\r\u001b[2KWarmup stopped.\n');
    const stopped = output;
    await vi.advanceTimersByTimeAsync(160);
    expect(output).toBe(stopped);
  } finally {
    vi.useRealTimers();
  }
});

it.each([false, true])('cleans up failed progress without rendering raw errors, tty=%s', async (isTTY) => {
  let output = '';
  await expect(
    Effect.runPromise(
      withWarmupProgress(Effect.fail(new Error('synthetic-sensitive-error')), {
        isTTY,
        write: (text) => {
          output += text;
        },
      }),
    ),
  ).rejects.toThrow('synthetic-sensitive-error');
  expect(output).toContain('Warmup failed.\n');
  expect(output).not.toContain('synthetic-sensitive-error');
  expect(output.includes('\r\u001b[2K')).toBe(isTTY);
});

it('formats validated diagnostics with sanitized model claims and explicit unknown persistence', async () => {
  const fixture = await warmupFixture({ candidate: { ...claims, summary: '\u001b[31mclaimed\u001b[0m\nnew line' } });
  try {
    const report = await Effect.runPromise(fixture.run());
    const text = formatWarmupReport(report, { color: false });
    expect(text).toContain('Warmup ready. This is not a review.');
    expect(text).toContain('Model claim: claimed new line');
    expect(text).toContain('Persistence: unknown. Database path: unknown.');
    expect(text).not.toContain('\u001b');
    expect(() => formatWarmupReport({ gate: 'ready' }, { color: false })).toThrow();
  } finally {
    await fixture.close();
  }
});
