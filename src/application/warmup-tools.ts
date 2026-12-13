import { createHash } from 'node:crypto';
import { Effect, Exit } from 'effect';
import { keys, name, record, type McpToolCatalog } from '../mcp/contracts.ts';
import { compileSchema, jsonBytes } from '../mcp/schema.ts';
import type { ReviewToolResult, ToolDispatcher } from '../mcp/tools.ts';
import { parseModelBinding } from '../model-runtime/contracts.ts';
import type { ConversationTool } from '../model-runtime/types.ts';
import { WARMUP_COMPONENTS, type OperationObservation, type WarmupReport } from '../review/warmup-report.ts';
import type { SchemaValidator } from '../schema.ts';
import { BudgetFailure } from './budget.ts';
import type { WarmupContext, WarmupOperation, WarmupRequest } from './warmup.ts';

export function snapshotWarmupRequest(value: unknown): WarmupRequest {
  jsonBytes(value, 131072);
  const input = record(JSON.parse(JSON.stringify(value)));
  keys(input, [
    'binding',
    'controls',
    'components',
    'indexing',
    ...(Object.hasOwn(input, 'outputMode') ? ['outputMode'] : []),
  ]);
  if (input.outputMode !== undefined && input.outputMode !== 'portable-json' && input.outputMode !== 'json-object')
    throw new Error('Invalid warmup output mode');
  parseModelBinding(input.binding);
  const controls = record(input.controls);
  if (
    !Object.hasOwn(controls, 'maxOutputTokens') ||
    !Object.hasOwn(controls, 'limits') ||
    Object.keys(controls).some((key) => !['maxOutputTokens', 'limits', 'reasoning', 'temperature'].includes(key))
  )
    throw new Error('Invalid warmup controls');
  const components = record(input.components);
  const aliases = new Set<string>();
  for (const id of new Set([...WARMUP_COMPONENTS, ...Object.keys(components)])) {
    name(id);
    const alias = componentProbeAlias(id);
    if (aliases.has(alias)) throw new Error('Colliding warmup component aliases');
    aliases.add(alias);
  }
  function operation(value: unknown): void {
    const selected = record(value);
    keys(selected, ['call', 'resultSchema']);
    const call = record(selected.call);
    keys(call, ['kind', 'connectionId', 'name', 'arguments']);
    if (call.kind !== 'mcp') throw new Error('Warmup requires MCP operations');
    name(call.connectionId);
    name(call.name);
    record(call.arguments);
    record(selected.resultSchema);
  }
  for (const component of Object.values(components)) if (component !== null) operation(component);
  const indexing = record(input.indexing);
  if (indexing.mode === 'disabled') keys(indexing, ['mode']);
  else {
    keys(indexing, ['mode', 'provider', 'required', 'probe', 'indexOrReuse', 'query']);
    if (indexing.mode !== 'selected' || typeof indexing.required !== 'boolean')
      throw new Error('Invalid indexing selection');
    name(indexing.provider);
    for (const key of ['probe', 'indexOrReuse', 'query']) operation(indexing[key]);
  }
  // The closed input checks establish the plan; native conversation controls are also validated by its executor.
  return input as unknown as WarmupRequest;
}

function componentProbeAlias(id: string): string {
  // Native tool names allow 64 characters, including the legacy probe_ prefix.
  const suffix =
    id.length <= 58 ? id.replaceAll(/[.-]/gu, '_') : createHash('sha256').update(id).digest('hex').slice(0, 58);
  return `probe_${suffix}`;
}

interface PlannedOperation {
  readonly operation: WarmupOperation;
  readonly observation: OperationObservation;
  readonly validate: SchemaValidator;
  readonly requires?: OperationObservation;
  readonly indexStage?: 'prepare' | 'query';
}
export function prepareWarmupTools(
  request: WarmupRequest,
  context: WarmupContext,
  components: WarmupReport['components'],
  indexing: WarmupReport['indexing'],
  catalogs: ReadonlyMap<string, McpToolCatalog>,
) {
  const plan = new Map<string, PlannedOperation>();
  const definitions: ConversationTool[] = [];
  const metadata: {
    action: 'index' | 'reuse' | null;
    persistence: WarmupReport['indexing']['persistence'];
    databasePath: string | null;
  } = {
    action: null,
    persistence: 'unknown',
    databasePath: null,
  };
  function add(
    alias: string,
    operation: WarmupOperation,
    observation: OperationObservation,
    requires?: OperationObservation,
    indexStage?: 'prepare' | 'query',
  ) {
    const call = operation.call;
    if (call.kind !== 'mcp') throw new Error('Warmup requires explicitly configured MCP operations');
    const validate = compileSchema(operation.resultSchema, 16384);
    if (!catalogs.get(call.connectionId)?.some((tool) => tool.name === call.name)) return false;
    plan.set(alias, {
      operation,
      observation,
      validate,
      ...(requires === undefined ? {} : { requires }),
      ...(indexStage === undefined ? {} : { indexStage }),
    });
    definitions.push({
      definition: {
        name: alias,
        description: `Run the trusted ${alias} operation.`,
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
      route: { kind: 'mcp', connectionId: call.connectionId, name: alias },
    });
    return true;
  }
  for (const [id, component] of Object.entries(components)) {
    const operation = request.components[id];
    if (operation != null && component.discovered) add(componentProbeAlias(id), operation, component.probe);
  }
  if (request.indexing.mode === 'selected') {
    const selected = request.indexing;
    if (
      add('index_probe', selected.probe, indexing.probe) &&
      add('index_prepare', selected.indexOrReuse, indexing.indexOrReuse, indexing.probe, 'prepare')
    )
      add('index_query', selected.query, indexing.query, indexing.indexOrReuse, 'query');
  }
  const observationError = (): ReviewToolResult => ({
    status: 'tool-error',
    content: [{ type: 'text', text: 'Warmup observation or prerequisite did not succeed.' }],
    redacted: false,
  });
  const tools: Pick<ToolDispatcher, 'call'> = {
    call: (call, toolContext) =>
      Effect.gen(function* () {
        const selected = plan.get(call.name);
        if (
          selected === undefined ||
          call.kind !== 'mcp' ||
          selected.operation.call.kind !== 'mcp' ||
          call.connectionId !== selected.operation.call.connectionId ||
          Object.keys(record(call.arguments)).length !== 0 ||
          selected.observation.status !== 'not-called'
        )
          return yield* Effect.fail(new Error('Warmup operation denied'));
        if (selected.requires !== undefined && selected.requires.status !== 'success') return observationError();
        const started = performance.now();
        selected.observation.status = 'failed';
        const execute = Effect.gen(function* () {
          const result = yield* context.tools.call(selected.operation.call, toolContext);
          if (result.status !== 'success') {
            selected.observation.status = 'tool-error';
            return result;
          }
          const changes: Partial<typeof metadata> = {};
          yield* Effect.try({
            try: () => {
              jsonBytes(result.structuredContent, 65536);
              if (!selected.validate(result.structuredContent)) throw new Error('Invalid warmup observation');
              if (selected.indexStage === undefined) return;
              const data = record(result.structuredContent);
              const snapshot = toolContext.capture.contextSnapshot;
              if (
                snapshot === undefined ||
                data.repository !== snapshot.repository ||
                data.head !== snapshot.head ||
                data.sourceDirectory !== toolContext.capture.sourceDirectory
              )
                throw new Error('Warmup identity mismatch');
              if (selected.indexStage === 'prepare') {
                if (data.action !== 'index' && data.action !== 'reuse') throw new Error('Missing index operation');
                changes.action = data.action;
              } else if (
                data.action !== 'query' ||
                !Array.isArray(data.matches) ||
                data.matches.length === 0 ||
                data.matches.some((path: unknown) => typeof path !== 'string')
              )
                throw new Error('Missing query evidence');
              if (data.persistence !== undefined) {
                if (
                  data.persistence !== 'shared' &&
                  data.persistence !== 'session-only' &&
                  data.persistence !== 'unknown'
                )
                  throw new Error('Invalid persistence observation');
                changes.persistence = data.persistence;
              }
              if (data.databasePath !== undefined) {
                if (data.databasePath !== null && typeof data.databasePath !== 'string')
                  throw new Error('Invalid database path observation');
                changes.databasePath = data.databasePath;
              }
            },
            catch: () => {
              selected.observation.status = 'invalid';
              return new Error('Invalid warmup observation');
            },
          });
          if (selected.indexStage === 'query') {
            // The result contract established a non-empty array of paths.
            const paths = record(result.structuredContent).matches as string[];
            const witness = {
              kind: 'capture' as const,
              name: 'read_file' as const,
              arguments: { path: paths[0], startLine: 1, endLine: 1 },
            };
            const reservation = yield* context.budget.reserve({
              kind: 'tool',
              outputTokens: 0,
              requestBytes: Buffer.byteLength(JSON.stringify(witness)),
              conversationBytes: 0,
            });
            yield* context.tools.call(witness, toolContext).pipe(
              Effect.onExit((exit) =>
                context.budget.record({
                  reservation,
                  responseBytes: Exit.isSuccess(exit) ? Buffer.byteLength(JSON.stringify(exit.value)) : 0,
                }),
              ),
              Effect.mapError((error) => {
                if (error instanceof BudgetFailure) return error;
                selected.observation.status = 'invalid';
                return new Error('Invalid captured query evidence');
              }),
            );
          }
          Object.assign(metadata, changes);
          selected.observation.status = 'success';
          return result;
        });
        return yield* execute.pipe(
          Effect.catch((error) =>
            error instanceof BudgetFailure ? Effect.fail(error) : Effect.succeed(observationError()),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              selected.observation.durationMs = performance.now() - started;
            }),
          ),
        );
      }),
  };
  return { definitions, tools, metadata };
}
