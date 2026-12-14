import { Effect } from 'effect';
import { compileZodSchema, type SchemaValidator } from '../schema.ts';
import { json, object } from './contracts.ts';
import { safeModelRejection } from './rejection.ts';
import { ModelFailure, type JsonObject, type JsonValue } from './types.ts';

const keywords = new Set([
  '$schema',
  'type',
  'title',
  'description',
  'default',
  'examples',
  'enum',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
]);

/** Bounded structural schemas only: no remote references, regexes, formats or executable validators. */
export const compileModelSchema = Effect.fnUntraced(function* (
  schema: JsonObject,
): Effect.fn.Return<SchemaValidator, ModelFailure> {
  let nodes = 0;
  const visit = (value: unknown, depth: number): Effect.Effect<void, ModelFailure> =>
    Effect.gen(function* () {
      if (++nodes > 512 || depth > 12) return yield* Effect.fail(new ModelFailure('invalid-request'));
      const input = yield* Effect.try({
        try: () => object(value, 'invalid-request'),
        catch: () => new ModelFailure('invalid-request'),
      });
      if (Object.keys(input).some((key) => !keywords.has(key)))
        return yield* Effect.fail(new ModelFailure('invalid-request'));
      // Fractional divisors need an explicit precision policy; reject them instead of guessing a tolerance.
      if (
        input.multipleOf !== undefined &&
        (typeof input.multipleOf !== 'number' || !Number.isInteger(input.multipleOf) || input.multipleOf <= 0)
      )
        return yield* Effect.fail(new ModelFailure('invalid-request'));
      if (input.properties !== undefined) {
        const properties = yield* Effect.try({
          try: () => object(input.properties, 'invalid-request'),
          catch: () => new ModelFailure('invalid-request'),
        });
        if (Object.keys(properties).length > 128) return yield* Effect.fail(new ModelFailure('invalid-request'));
        for (const child of Object.values(properties)) yield* visit(child, depth + 1);
      }
      for (const child of [input.items, input.additionalProperties]) {
        if (child !== undefined && typeof child !== 'boolean') yield* visit(child, depth + 1);
      }
    });
  yield* visit(schema, 0);
  const canonical: unknown = yield* Effect.try({
    try: () => JSON.parse(JSON.stringify(json(schema, 'invalid-request'))),
    catch: () => new ModelFailure('invalid-request'),
  });
  return yield* compileZodSchema(canonical).pipe(Effect.mapError(() => new ModelFailure('invalid-request')));
});
/** Preserve known schema property names and array offsets, but mask arbitrary map keys. */
function schemaInstancePath(path: string, schema: unknown): string {
  const safe: string[] = [];
  let current = schema;
  for (const token of path.split('/').slice(1)) {
    const node = object(current, 'invalid-request');
    const key = token.replace(/~1/gu, '/').replace(/~0/gu, '~');
    const array = node.type === 'array' || (Array.isArray(node.type) && node.type.includes('array'));
    if (array && /^(0|[1-9][0-9]*)$/u.test(key)) {
      safe.push(token);
      current = node.items;
    } else if (node.properties !== undefined && Object.hasOwn(object(node.properties, 'invalid-request'), key)) {
      safe.push(token);
      current = object(node.properties, 'invalid-request')[key];
    } else {
      safe.push('*');
      current = node.additionalProperties;
    }
  }
  return safe.length === 0 ? '' : `/${safe.join('/')}`;
}
export function parseModelJson(text: string, validate: SchemaValidator): JsonValue {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ModelFailure('output-schema', undefined, { rejection: { subcode: 'json-syntax' } });
  }
  if (!validate(value)) {
    const rejections = (validate.errors ?? []).slice(0, 8).flatMap((error) => {
      const safe = safeModelRejection({
        subcode: 'json-schema',
        path: schemaInstancePath(error.instancePath, validate.schema),
        schemaPath: error.schemaPath,
        keyword: error.keyword,
        ...(error.missingProperty === undefined ? {} : { missingProperty: error.missingProperty }),
      });
      return safe === undefined ? [] : [safe];
    });
    const rejection = rejections[0] ?? { subcode: 'json-schema' as const };
    throw new ModelFailure('output-schema', undefined, { rejection, rejections });
  }
  return json(value, 'output-schema');
}
