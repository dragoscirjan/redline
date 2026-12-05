import stringWidth from 'string-width';
import type { ReviewProgressObserver, ReviewResult } from '../../application/review.ts';
import { ToolAllowance } from '../../mcp/contracts.ts';
import { terminalText } from '../text.ts';

export interface CliProgressOutput {
  readonly isTTY: boolean;
  readonly columns?: number | undefined;
  readonly write: (text: string) => void;
}

const phases = {
  capture: 'Capturing Git changes',
  warmup: 'Checking configured tools and warmup',
  review: 'Reviewing files',
  artifacts: 'Writing validated artifacts',
} as const;

/** Presentation only. No model text, failure details or inferred percentages. */
export function createCliProgress(
  output: CliProgressOutput,
  credentials: Readonly<Record<string, string>> = {},
): {
  readonly event: ReviewProgressObserver;
  readonly finish: (status: ReviewResult['status']) => void;
} {
  const redaction = new ToolAllowance();
  redaction.register(credentials);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const fit = (text: string) => {
    if (!output.isTTY) return text;
    const columns = output.columns ?? 88;
    const width = Number.isFinite(columns) ? Math.max(1, Math.min(240, Math.floor(columns) - 1)) : 87;
    if (stringWidth(text) <= width) return text;
    let clipped = '';
    let cells = 0;
    for (const { segment } of segmenter.segment(text)) {
      const size = stringWidth(segment);
      if (cells + size > width - 1) break;
      clipped += segment;
      cells += size;
    }
    return clipped + '…';
  };
  const safePath = (path: string) => {
    try {
      const value = redaction.redact(path);
      return typeof value === 'string' ? terminalText(value) : '[unavailable]';
    } catch {
      return '[unavailable]';
    }
  };
  let stopped = false;
  let phase = '';
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const clear = '\u001b[2K\r';
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    timer = undefined;
  };
  const write = (text: string) => {
    try {
      output.write(text);
    } catch {
      // A broken progress destination must not interrupt review work or leak a timer.
      stop();
    }
  };
  const render = () => write(clear + fit(`${['|', '/', '-', '\\'][frame % 4]} ${phase}`));
  return {
    event: (event) => {
      if (stopped) return;
      if (event.kind === 'phase') {
        phase = phases[event.phase];
        if (output.isTTY) render();
        else write(`Progress: ${phase}.\n`);
      } else {
        const line = `${output.isTTY ? '•' : '-'} ${event.outcome} ${safePath(event.path)}`;
        write(`${output.isTTY ? clear : ''}${fit(line)}\n`);
        if (output.isTTY && !stopped) render();
      }
      if (output.isTTY && !stopped && timer === undefined) {
        timer = setInterval(() => {
          frame++;
          render();
        }, 80);
        timer.unref();
      }
    },
    finish: (status) => {
      if (stopped) return;
      stop();
      write(`${output.isTTY && phase !== '' ? clear : ''}${fit(`Progress: Review ${status}.`)}\n`);
    },
  };
}
