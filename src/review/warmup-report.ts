import { Effect } from 'effect';
import { name } from '../mcp/contracts.ts';
import { compileSchema, jsonBytes } from '../mcp/schema.ts';
import type { JsonObject } from '../model-runtime/types.ts';

export const WARMUP_PROMPT_ID = 'redline-warmup/v1' as const;
export const WARMUP_COMPONENTS = ['cgc', 'gitnexus', 'sequential-thinking', 'context-mode'] as const;
export type WarmupComponent = string;
export interface WarmupClaims {
  readonly summary: string;
  readonly components: Readonly<Record<WarmupComponent, { readonly available: boolean; readonly detail: string }>>;
}
export interface OperationObservation {
  status: 'not-configured' | 'not-called' | 'success' | 'tool-error' | 'invalid' | 'failed';
  durationMs: number;
  readonly connectionId: string | null;
  readonly tool: string | null;
}
export interface WarmupReport {
  readonly version: 1;
  readonly kind: 'warmup-diagnostics';
  readonly promptId: typeof WARMUP_PROMPT_ID;
  readonly runId: string;
  readonly identity: {
    readonly repository: string;
    readonly base: string;
    readonly head: string;
    readonly sourceDirectory: string;
  };
  readonly gate: 'ready' | 'blocked';
  readonly requiredCapabilityFailure: boolean;
  readonly model: {
    readonly status: 'valid' | 'invalid' | 'failed';
    readonly claims: WarmupClaims | null;
    readonly failure: string | null;
  };
  readonly components: Readonly<
    Record<WarmupComponent, { readonly discovered: boolean; readonly probe: OperationObservation }> &
      Record<(typeof WARMUP_COMPONENTS)[number], { readonly discovered: boolean; readonly probe: OperationObservation }>
  >;
  readonly indexing: {
    readonly mode: 'disabled' | 'selected';
    readonly provider: string | null;
    readonly required: boolean;
    readonly ready: boolean;
    readonly action: 'index' | 'reuse' | null;
    readonly probe: OperationObservation;
    readonly indexOrReuse: OperationObservation;
    readonly query: OperationObservation;
    readonly persistence: 'shared' | 'session-only' | 'unknown';
    readonly databasePath: string | null;
  };
  readonly elapsedMs: number;
  readonly warnings: readonly string[];
}
const text = { type: 'string', maxLength: 4096 };
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const componentClaim = object({ available: { type: 'boolean' }, detail: text });
export function createWarmupClaimsSchema(componentNames: readonly string[]): JsonObject {
  return object({
    summary: text,
    components: object(Object.fromEntries(componentNames.map((id) => [id, componentClaim]))),
  }) as JsonObject;
}
export const warmupClaimsSchema = createWarmupClaimsSchema(WARMUP_COMPONENTS);
const savedClaimsSchema = {
  ...warmupClaimsSchema,
  properties: {
    summary: text,
    components: {
      ...object(Object.fromEntries(WARMUP_COMPONENTS.map((id) => [id, componentClaim]))),
      additionalProperties: componentClaim,
    },
  },
};
const observation = object({
  status: { type: 'string', enum: ['not-configured', 'not-called', 'success', 'tool-error', 'invalid', 'failed'] },
  durationMs: { type: 'number', minimum: 0 },
  connectionId: { ...text, type: ['string', 'null'] },
  tool: { ...text, type: ['string', 'null'] },
});
export const warmupReportSchema = object({
  version: { const: 1 },
  kind: { const: 'warmup-diagnostics' },
  promptId: { const: WARMUP_PROMPT_ID },
  runId: { type: 'string', minLength: 1, maxLength: 128 },
  identity: object({ repository: text, base: text, head: text, sourceDirectory: text }),
  gate: { enum: ['ready', 'blocked'] },
  requiredCapabilityFailure: { type: 'boolean' },
  model: object({
    status: { enum: ['valid', 'invalid', 'failed'] },
    claims: { ...savedClaimsSchema, type: ['object', 'null'] },
    failure: { type: ['string', 'null'], maxLength: 128 },
  }),
  components: {
    ...object(
      Object.fromEntries(
        WARMUP_COMPONENTS.map((id) => [id, object({ discovered: { type: 'boolean' }, probe: observation })]),
      ),
    ),
    additionalProperties: object({ discovered: { type: 'boolean' }, probe: observation }),
  },
  indexing: object({
    mode: { enum: ['disabled', 'selected'] },
    provider: { type: ['string', 'null'], minLength: 1, maxLength: 128 },
    required: { type: 'boolean' },
    ready: { type: 'boolean' },
    action: { enum: ['index', 'reuse', null] },
    probe: observation,
    indexOrReuse: observation,
    query: observation,
    persistence: { enum: ['shared', 'session-only', 'unknown'] },
    databasePath: { ...text, type: ['string', 'null'] },
  }),
  elapsedMs: { type: 'number', minimum: 0 },
  warnings: { type: 'array', items: text, maxItems: 32 },
});
const validateClaims = Effect.runSync(compileSchema(savedClaimsSchema, 16384));
const validateReport = Effect.runSync(compileSchema(warmupReportSchema, 32768));
export function parseWarmupClaims(value: unknown): WarmupClaims {
  jsonBytes(value, 32768);
  if (!validateClaims(value)) throw new Error('Invalid warmup claims');
  // The closed runtime schema above establishes the serialized public type.
  const claims = value as WarmupClaims;
  for (const id of Object.keys(claims.components)) name(id);
  return claims;
}
export function warmupGate(
  report: Pick<WarmupReport, 'model' | 'indexing' | 'requiredCapabilityFailure'>,
): 'ready' | 'blocked' {
  return report.model.status !== 'valid' ||
    report.requiredCapabilityFailure ||
    (report.indexing.required && !report.indexing.ready)
    ? 'blocked'
    : 'ready';
}
export function parseWarmupReport(value: unknown): WarmupReport {
  jsonBytes(value, 131072);
  if (!validateReport(value)) throw new Error('Invalid warmup report');
  // Shape validation precedes the semantic checks below.
  const report = value as WarmupReport;
  for (const id of Object.keys(report.components)) name(id);
  if (report.model.claims !== null) parseWarmupClaims(report.model.claims);
  const index = report.indexing;
  if (index.provider !== null) name(index.provider);
  const ready =
    index.mode === 'selected' &&
    [index.probe, index.indexOrReuse, index.query].every((item) => item.status === 'success');
  const observations = [
    ...Object.values(report.components).map((component) => component.probe),
    index.probe,
    index.indexOrReuse,
    index.query,
  ];
  const attempted = (operation: OperationObservation): boolean =>
    operation.status !== 'not-called' && operation.status !== 'not-configured';
  if (
    observations.some((item) =>
      item.status === 'not-configured'
        ? item.tool !== null || item.connectionId !== null
        : item.tool === null || item.connectionId === null,
    ) ||
    Object.values(report.components).some(
      (component) => !component.discovered && component.probe.status === 'success',
    ) ||
    (index.indexOrReuse.status === 'success' && index.action === null) ||
    (attempted(index.query) && index.indexOrReuse.status !== 'success') ||
    (attempted(index.indexOrReuse) && index.probe.status !== 'success') ||
    index.ready !== ready ||
    report.gate !== warmupGate(report) ||
    (report.model.status === 'valid') !== (report.model.claims !== null) ||
    (report.model.status === 'valid') !== (report.model.failure === null) ||
    (index.mode === 'disabled' &&
      (index.provider !== null ||
        index.required ||
        index.action !== null ||
        index.persistence !== 'unknown' ||
        index.databasePath !== null ||
        [index.probe, index.indexOrReuse, index.query].some((item) => item.status !== 'not-configured'))) ||
    (index.mode === 'selected' && index.provider === null)
  )
    throw new Error('Inconsistent warmup report');
  return JSON.parse(JSON.stringify(report)) as WarmupReport;
}
