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

export const snapshotWarmupRequest = Effect.fnUntraced(function* (
  value: unknown,
): Effect.fn.Return<WarmupRequest, Error> {
  yield* Effect.try(() => jsonBytes(value, 131072));
  const input = yield* Effect.try(() => record(JSON.parse(JSON.stringify(value))));
  yield* Effect.try(() =>
    keys(input, [
      'binding',
      'controls',
      'components',
      'indexing',
      ...(Object.hasOwn(input, 'outputMode') ? ['outputMode'] : []),
    ]),
  );
  if (input.outputMode !== undefined && input.outputMode !== 'portable-json' && input.outputMode !== 'json-object')
    return yield* Effect.fail(new Error('Invalid warmup output mode'));
  yield* Effect.try(() => parseModelBinding(input.binding));
  const controls = yield* Effect.try(() => record(input.controls));
  if (
    !Object.hasOwn(controls, 'maxOutputTokens') ||
    !Object.hasOwn(controls, 'limits') ||
    Object.keys(controls).some((key) => !['maxOutputTokens', 'limits', 'reasoning', 'temperature'].includes(key))
  )
    return yield* Effect.fail(new Error('Invalid warmup controls'));
  const components = yield* Effect.try(() => record(input.components));
  const aliases = new Set<string>();
  for (const id of new Set([...WARMUP_COMPONENTS, ...Object.keys(components)])) {
    yield* Effect.try(() => name(id));
    const alias = componentProbeAlias(id);
    if (aliases.has(alias)) return yield* Effect.fail(new Error('Colliding warmup component aliases'));
    aliases.add(alias);
  }
  const operation = Effect.fnUntraced(function* (value: unknown) {
    const selected = yield* Effect.try(() => record(value));
    yield* Effect.try(() => keys(selected, ['call', 'resultSchema']));
    const call = yield* Effect.try(() => record(selected.call));
    yield* Effect.try(() => keys(call, ['kind', 'connectionId', 'name', 'arguments']));
    if (call.kind !== 'mcp') return yield* Effect.fail(new Error('Warmup requires MCP operations'));
    yield* Effect.try(() => name(call.connectionId));
    yield* Effect.try(() => name(call.name));
    yield* Effect.try(() => record(call.arguments));
    yield* Effect.try(() => record(selected.resultSchema));
  });
  for (const component of Object.values(components)) if (component !== null) yield* operation(component);
  const indexing = yield* Effect.try(() => record(input.indexing));
  if (indexing.mode === 'disabled') yield* Effect.try(() => keys(indexing, ['mode']));
  else {
    yield* Effect.try(() => keys(indexing, ['mode', 'provider', 'required', 'probe', 'indexOrReuse', 'query']));
    if (indexing.mode !== 'selected' || typeof indexing.required !== 'boolean')
      return yield* Effect.fail(new Error('Invalid indexing selection'));
    yield* Effect.try(() => name(indexing.provider));
    for (const key of ['probe', 'indexOrReuse', 'query']) yield* operation(indexing[key]);
  }
  // The closed input checks establish the plan; native conversation controls are also validated by its executor.
  return input as unknown as WarmupRequest;
});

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
export const prepareWarmupTools = Effect.fnUntraced(function* (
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
  const add = Effect.fnUntraced(function* (
    alias: string,
    operation: WarmupOperation,
    observation: OperationObservation,
    requires?: OperationObservation,
    indexStage?: 'prepare' | 'query',
  ) {
    const call = operation.call;
    if (call.kind !== 'mcp')
      return yield* Effect.fail(new Error('Warmup requires explicitly configured MCP operations'));
    const validate = yield* compileSchema(operation.resultSchema, 16384);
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
  });
  for (const [id, component] of Object.entries(components)) {
    const operation = request.components[id];
    if (operation != null && component.discovered) yield* add(componentProbeAlias(id), operation, component.probe);
  }
  if (request.indexing.mode === 'selected') {
    const selected = request.indexing;
    if (
      (yield* add('index_probe', selected.probe, indexing.probe)) &&
      (yield* add('index_prepare', selected.indexOrReuse, indexing.indexOrReuse, indexing.probe, 'prepare'))
    )
      yield* add('index_query', selected.query, indexing.query, indexing.indexOrReuse, 'query');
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
          yield* Effect.gen(function* () {
            yield* Effect.try(() => jsonBytes(result.structuredContent, 65536));
            if (!selected.validate(result.structuredContent))
              return yield* Effect.fail(new Error('Invalid warmup observation'));
            if (selected.indexStage === undefined) return;
            const data = yield* Effect.try(() => record(result.structuredContent));
            const snapshot = toolContext.capture.contextSnapshot;
            if (
              snapshot === undefined ||
              data.repository !== snapshot.repository ||
              data.head !== snapshot.head ||
              data.sourceDirectory !== toolContext.capture.sourceDirectory
            )
              return yield* Effect.fail(new Error('Warmup identity mismatch'));
            if (selected.indexStage === 'prepare') {
              if (data.action !== 'index' && data.action !== 'reuse')
                return yield* Effect.fail(new Error('Missing index operation'));
              changes.action = data.action;
            } else if (
              data.action !== 'query' ||
              !Array.isArray(data.matches) ||
              data.matches.length === 0 ||
              data.matches.some((path: unknown) => typeof path !== 'string')
            )
              return yield* Effect.fail(new Error('Missing query evidence'));
            if (data.persistence !== undefined) {
              if (
                data.persistence !== 'shared' &&
                data.persistence !== 'session-only' &&
                data.persistence !== 'unknown'
              )
                return yield* Effect.fail(new Error('Invalid persistence observation'));
              changes.persistence = data.persistence;
            }
            if (data.databasePath !== undefined) {
              if (data.databasePath !== null && typeof data.databasePath !== 'string')
                return yield* Effect.fail(new Error('Invalid database path observation'));
              changes.databasePath = data.databasePath;
            }
          }).pipe(
            Effect.mapError(() => {
              selected.observation.status = 'invalid';
              return new Error('Invalid warmup observation');
            }),
          );
          if (selected.indexStage === 'query') {
            // The result contract established a non-empty array of paths.
            const paths = record(result.structuredContent).matches as string[];
            const witness = {
              kind: 'capture' as const,
              name: 'read_file' as const,
              arguments: { path: paths[0], startLine: 1, endLine: 1 },
            };
            const reservation = yield* context.budget.reserve(
              {
                kind: 'tool',
                outputTokens: 0,
                requestBytes: Buffer.byteLength(JSON.stringify(witness)),
                conversationBytes: 0,
              },
              context.toolAllowance,
            );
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
});
