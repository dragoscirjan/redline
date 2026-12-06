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
type FileState = 'queued' | 'running' | 'clean' | 'findings' | 'omitted';

/** Presentation only. Ora owns animation and cursor cleanup, not review execution. */
export function createCliProgress(
  output: CliProgressOutput,
  credentials: Readonly<Record<string, string>> = {},
): {
  readonly event: ReviewProgressObserver;
  readonly finish: (status: ReviewResult['status']) => void;
} {
  const colored = output.isTTY && output.color === true;
  const colors = new Chalk({ level: colored ? 1 : 0 });
  const symbols: Readonly<Record<FileState, string>> = colored
    ? {
        queued: colors.gray('○'),
        running: colors.cyan('○'),
        clean: colors.green('●'),
        findings: colors.red('●'),
        omitted: colors.yellow('●'),
      }
    : { queued: '.', running: 'o', clean: '+', findings: 'x', omitted: '!' };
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
  const files = new Map<string, { readonly path: string; state: FileState }>();
  const active = new Map<string, string>();
  let processed = 0;
  let stopped = false;
  let phase: keyof typeof phases | undefined;
  const strip = () => {
    const suffix = ` ${processed}/${files.size} processed`;
    const available = Math.max(0, width() - stringWidth(suffix) - 2);
    if (available === 0) return fit(suffix.trimStart());
    const truncated = files.size > available;
    const limit = available - (truncated ? 1 : 0);
    const markers: string[] = [];
    for (const file of files.values()) {
      if (markers.length >= limit) break;
      markers.push(symbols[file.state]);
    }
    return '[' + markers.join('') + (truncated ? colors.dim('…') : '') + ']' + suffix;
  };
  const redraw = () => {
    if (phase === undefined) return;
    const enabled = output.isTTY && width() >= 4;
    if (!enabled) {
      spinner.stop();
      spinner.isEnabled = false;
      return;
    }
    spinner.isEnabled = true;
    const path = [...active.values()].at(-1);
    const title =
      phase === 'review' && path !== undefined
        ? `Reviewing ${safePath(path)}${active.size > 1 ? ` (+${active.size - 1} active)` : ''}`
        : phases[phase];
    spinner.text = colors.cyan(fit(title, 2)) + (files.size === 0 ? '' : '\n' + strip());
    if (spinner.isSpinning) spinner.render();
    else spinner.start();
  };
  const stop = () => {
    stopped = true;
    spinner.stop();
    output.stream.removeListener('error', stop);
    output.stream.removeListener('resize', resize);
  };
  const resize = () => {
    if (stopped) return;
    try {
      redraw();
    } catch {
      stop();
    }
  };
  output.stream.once('error', stop);
  output.stream.on('resize', resize);
  const write = (text: string) => output.stream.write(text);
  return {
    event: (event) => {
      if (stopped) return;
      try {
        if (event.kind === 'phase') {
          phase = event.phase;
          if (!output.isTTY || width() < 4) write(colors.cyan(fit(`Progress: ${phases[phase]}.`)) + '\n');
        } else if (event.kind === 'plan') {
          files.clear();
          active.clear();
          processed = 0;
          for (const file of event.files) files.set(file.fileId, { path: file.path, state: 'queued' });
        } else {
          const file = files.get(event.fileId);
          if (file === undefined) return;
          if (event.kind === 'file-start') {
            if (file.state !== 'queued' && file.state !== 'running') return;
            file.state = 'running';
            active.delete(event.fileId);
            active.set(event.fileId, file.path);
          } else {
            if (file.state === 'queued' || file.state === 'running') processed++;
            file.state = event.outcome;
            active.delete(event.fileId);
          }
        }
        redraw();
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
