import { Chalk } from 'chalk';
import ora from 'ora';
import stringWidth from 'string-width';
import type { ReviewProgressObserver, ReviewResult } from '../../application/review.ts';
import { ToolAllowance } from '../../mcp/contracts.ts';
import { terminalText } from '../text.ts';

export interface CliProgressOutput {
  readonly isTTY: boolean;
  readonly columns?: number | undefined;
  readonly color?: boolean;
  readonly stream: NodeJS.WritableStream;
}

const phases = {
  capture: 'Capturing Git changes',
  warmup: 'Checking configured tools and warmup',
  review: 'Reviewing files',
  artifacts: 'Writing validated artifacts',
} as const;

/** Presentation only. Ora owns animation and cursor cleanup, not review execution. */
export function createCliProgress(
  output: CliProgressOutput,
  credentials: Readonly<Record<string, string>> = {},
): {
  readonly event: ReviewProgressObserver;
  readonly finish: (status: ReviewResult['status']) => void;
} {
  const colors = new Chalk({ level: output.isTTY && output.color === true ? 1 : 0 });
  const fileColor = { clean: colors.green, findings: colors.red, omitted: colors.yellow };
  const redaction = new ToolAllowance();
  redaction.register(credentials);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const width = () => {
    const columns = output.columns ?? 88;
    return Number.isFinite(columns) ? Math.max(1, Math.min(240, Math.floor(columns) - 1)) : 87;
  };
  const fit = (text: string, reserve = 0) => {
    if (!output.isTTY) return text;
    const available = Math.max(1, width() - reserve);
    if (stringWidth(text) <= available) return text;
    let clipped = '';
    let cells = 0;
    for (const { segment } of segmenter.segment(text)) {
      const size = stringWidth(segment);
      if (cells + size > available - 1) break;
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
  const spinner = ora({
    stream: output.stream,
    spinner: 'dots',
    isEnabled: output.isTTY && width() >= 4,
    color: false,
    hideCursor: false,
    discardStdin: false,
  });
  let stopped = false;
  let phase = '';
  const stop = () => {
    stopped = true;
    spinner.stop();
    output.stream.removeListener('error', stop);
  };
  output.stream.once('error', stop);
  const write = (text: string) => output.stream.write(text);
  return {
    event: (event) => {
      if (stopped) return;
      try {
        if (event.kind === 'phase') {
          phase = phases[event.phase];
          if (spinner.isEnabled) spinner.start(colors.cyan(fit(phase, 2)));
          else write(fit(`Progress: ${phase}.`) + '\n');
        } else {
          spinner.stop();
          write(
            fileColor[event.outcome](fit(`${output.isTTY ? '•' : '-'} ${event.outcome} ${safePath(event.path)}`)) +
              '\n',
          );
          if (spinner.isEnabled && phase !== '') spinner.start(colors.cyan(fit(phase, 2)));
        }
      } catch {
        // Presentation failures must not change review work or retain spinner resources.
        stop();
      }
    },
    finish: (status) => {
      if (stopped) return;
      stop();
      try {
        const style = status === 'completed' ? colors.green : status === 'failed' ? colors.red : colors.yellow;
        write(style(fit(`Progress: Review ${status}.`)) + '\n');
      } catch {
        // The spinner is already stopped even when its destination has closed.
      }
    },
  };
}
