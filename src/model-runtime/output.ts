import type { ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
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
export function compileModelSchema(schema: JsonObject): ValidateFunction {
  let nodes = 0;
  const visit = (value: unknown, depth: number): void => {
    if (++nodes > 512 || depth > 12) throw new ModelFailure('invalid-request');
    const input = object(value, 'invalid-request');
    if (Object.keys(input).some((key) => !keywords.has(key))) throw new ModelFailure('invalid-request');
    // Fractional divisors need an explicit precision policy; reject them instead of guessing a tolerance.
    if (
      input.multipleOf !== undefined &&
      (typeof input.multipleOf !== 'number' || !Number.isInteger(input.multipleOf) || input.multipleOf <= 0)
    )
      throw new ModelFailure('invalid-request');
    if (input.properties !== undefined) {
      const properties = object(input.properties, 'invalid-request');
      if (Object.keys(properties).length > 128) throw new ModelFailure('invalid-request');
      for (const child of Object.values(properties)) visit(child, depth + 1);
    }
    for (const child of [input.items, input.additionalProperties]) {
      if (child !== undefined && typeof child !== 'boolean') visit(child, depth + 1);
    }
  };
  visit(schema, 0);
  // Ajv's const/enum equality expects the same ordinary JSON object model as parsed answers.
  const canonical = JSON.parse(JSON.stringify(json(schema, 'invalid-request')));
  try {
    return new Ajv2020({ strict: true, allErrors: false, validateFormats: false, ownProperties: true }).compile(
      canonical,
    );
  } catch {
    throw new ModelFailure('invalid-request');
  }
}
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
export function parseModelJson(text: string, validate: ValidateFunction): JsonValue {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ModelFailure('output-schema', undefined, { rejection: { subcode: 'json-syntax' } });
  }
  if (!validate(value)) {
    const error = validate.errors?.[0];
    const rejection = safeModelRejection({
      subcode: 'json-schema',
      ...(error === undefined
        ? {}
        : {
            path: schemaInstancePath(error.instancePath, validate.schema),
            schemaPath: error.schemaPath,
            keyword: error.keyword,
          }),
    });
    throw new ModelFailure('output-schema', undefined, rejection === undefined ? undefined : { rejection });
  }
  return json(value, 'output-schema');
}
