import { stripVTControlCharacters } from 'node:util';
import { Effect } from 'effect';
import { parseWarmupReport, WARMUP_COMPONENTS } from '../../review/warmup-report.ts';

function terminalText(value: string): string {
  return stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
}
export function formatWarmupReport(value: unknown, options: { readonly color: boolean }): string {
  const report = parseWarmupReport(value);
  const title = `Warmup ${report.gate}. This is not a review.`;
  const lines = [
    options.color ? `\u001b[${report.gate === 'ready' ? '32' : '33'}m${title}\u001b[0m` : title,
    `Revision: ${terminalText(report.identity.head)}`,
    ...WARMUP_COMPONENTS.map(
      (id) =>
        `${id}: ${report.components[id].discovered ? 'discovered' : 'not discovered'}, probe ${report.components[id].probe.status}.`,
    ),
    `Indexing: ${report.indexing.mode}, provider ${report.indexing.provider ?? 'none'}, ready ${report.indexing.ready}.`,
    `Persistence: ${report.indexing.persistence}. Database path: ${terminalText(report.indexing.databasePath ?? 'unknown')}.`,
    `Model output: ${report.model.status}.`,
  ];
  if (report.model.claims !== null) lines.push(`Model claim: ${terminalText(report.model.claims.summary)}`);
  for (const warning of report.warnings) lines.push(`Warning: ${terminalText(warning)}`);
  return lines.join('\n') + '\n';
}

export interface WarmupProgressOutput {
  readonly isTTY: boolean;
  readonly write: (text: string) => void;
}
/** Presentation only. The caller still owns execution, validation and artifacts. */
export function withWarmupProgress<A, E, R>(
  work: Effect.Effect<A, E, R>,
  output: WarmupProgressOutput,
): Effect.Effect<A, E | Error, R> {
  const failed = () => new Error('Warmup progress output failed');
  return Effect.acquireUseRelease(
    Effect.try({
      try: () => {
        output.write(output.isTTY ? '\r| Warmup' : 'Warmup started.\n');
        const state = { timer: undefined as ReturnType<typeof setInterval> | undefined, outputFailed: false };
        if (output.isTTY) {
          let frame = 0;
          state.timer = setInterval(() => {
            try {
              output.write(`\r${['|', '/', '-', '\\'][++frame % 4]} Warmup`);
            } catch {
              state.outputFailed = true;
              clearInterval(state.timer);
            }
          }, 80);
        }
        return state;
      },
      catch: failed,
    }),
    () => work,
    (state, exit) =>
      Effect.try({
        try: () => {
          clearInterval(state.timer);
          const outcome =
            exit._tag === 'Success'
              ? 'finished'
              : exit.cause.reasons.some((reason) => reason._tag === 'Interrupt')
                ? 'stopped'
                : 'failed';
          output.write(`${output.isTTY ? '\r\u001b[2K' : ''}Warmup ${outcome}.\n`);
          return state.outputFailed;
        },
        catch: failed,
      }).pipe(Effect.flatMap((outputFailed) => (outputFailed ? Effect.fail(failed()) : Effect.void))),
  );
}
