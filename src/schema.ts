import { Effect } from 'effect';
import * as z from 'zod';

const type = z.enum(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const count = z.number().int().nonnegative();
const nodeSchema = z.strictObject({
  $schema: z.literal('https://json-schema.org/draft/2020-12/schema').optional(),
  type: z.union([type, z.array(type).min(1)]).optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  default: z.unknown().optional(),
  examples: z.array(z.unknown()).optional(),
  enum: z.array(z.unknown()).min(1).optional(),
  const: z.unknown().optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  required: z.array(z.string()).optional(),
  additionalProperties: z.union([z.boolean(), z.record(z.string(), z.unknown())]).optional(),
  items: z.union([z.boolean(), z.record(z.string(), z.unknown())]).optional(),
  minItems: count.optional(),
  maxItems: count.optional(),
  minLength: count.optional(),
  maxLength: count.optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  exclusiveMinimum: z.number().optional(),
  exclusiveMaximum: z.number().optional(),
  multipleOf: z.number().positive().optional(),
});
type SchemaNode = z.infer<typeof nodeSchema>;
export interface SchemaIssue {
  readonly instancePath: string;
  readonly schemaPath: string;
  readonly keyword: string;
  readonly missingProperty?: string;
}
export interface SchemaValidator {
  (value: unknown): boolean;
  readonly schema: unknown;
  errors: readonly SchemaIssue[] | null;
}
const pointer = (value: string | number) => String(value).replaceAll('~', '~0').replaceAll('/', '~1');

/** A canonical key for bounded JSON values: object order/prototypes and signed zero do not affect equality. */
function jsonKey(value: unknown): string | undefined {
  try {
    return JSON.stringify(value, (_key, item: unknown) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
        : item,
    );
  } catch {
    return undefined;
  }
}

/** JSON Schema wire contracts stay unchanged. Zod owns validation, not coercion or repair. */
export const compileZodSchema = Effect.fnUntraced(function* (
  schema: unknown,
): Effect.fn.Return<SchemaValidator, Error> {
  const compile = (raw: unknown): Effect.Effect<z.ZodType, Error> =>
    Effect.gen(function* () {
      if (typeof raw === 'boolean') return raw ? z.unknown() : z.never();
      const node = yield* Effect.try({
        try: () => nodeSchema.parse(raw),
        catch: () => new Error('Invalid schema node'),
      });
      const types = node.type === undefined ? [] : Array.isArray(node.type) ? node.type : [node.type];
      if (new Set(types).size !== types.length || (types.length > 1 && (types.length !== 2 || !types.includes('null'))))
        return yield* Effect.fail(new Error('Unsupported schema types'));
      const uses = Effect.fnUntraced(function* (names: (keyof SchemaNode)[], expected: string[]) {
        if (names.some((name) => node[name] !== undefined) && !types.some((name) => expected.includes(name)))
          return yield* Effect.fail(new Error('Schema keyword type mismatch'));
      });
      yield* uses(['properties', 'required', 'additionalProperties'], ['object']);
      yield* uses(['items', 'minItems', 'maxItems'], ['array']);
      yield* uses(['minLength', 'maxLength'], ['string']);
      yield* uses(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'], ['number', 'integer']);
      if (node.required !== undefined && new Set(node.required).size !== node.required.length)
        return yield* Effect.fail(new Error('Duplicate required field'));
      const declared = typeof raw === 'object' && raw !== null && 'properties' in raw ? raw.properties : undefined;
      if (
        node.additionalProperties === false &&
        node.required?.some((key) => declared === null || typeof declared !== 'object' || !Object.hasOwn(declared, key))
      )
        return yield* Effect.fail(new Error('Undeclared required field'));
      const members = node.enum?.map(jsonKey);
      const enumeration = members === undefined ? undefined : new Set(members);
      if (members !== undefined && (enumeration?.size !== members.length || enumeration?.has(undefined) === true))
        return yield* Effect.fail(new Error('Invalid enum members'));
      const constant = Object.hasOwn(node, 'const') ? jsonKey(node.const) : undefined;
      if (Object.hasOwn(node, 'const') && constant === undefined)
        return yield* Effect.fail(new Error('Invalid constant'));
      const typed = (name: z.infer<typeof type>): Effect.Effect<z.ZodType, Error> =>
        Effect.gen(function* () {
          if (name === 'null') return z.null();
          if (name === 'boolean') return z.boolean();
          if (name === 'string') {
            return z.string().superRefine((value, context) => {
              // JSON Schema counts Unicode code points, not UTF-16 code units.
              const length = Array.from(value).length;
              if (node.minLength !== undefined && length < node.minLength)
                context.addIssue({ code: 'custom', params: { keyword: 'minLength' }, message: 'minLength' });
              if (node.maxLength !== undefined && length > node.maxLength)
                context.addIssue({ code: 'custom', params: { keyword: 'maxLength' }, message: 'maxLength' });
            });
          }
          if (name === 'number' || name === 'integer') {
            return z.number().superRefine((value, context) => {
              const fail = (keyword: string) =>
                context.addIssue({ code: 'custom', params: { keyword }, message: keyword });
              if (name === 'integer' && !Number.isInteger(value)) fail('type');
              if (node.minimum !== undefined && value < node.minimum) fail('minimum');
              if (node.maximum !== undefined && value > node.maximum) fail('maximum');
              if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) fail('exclusiveMinimum');
              if (node.exclusiveMaximum !== undefined && value >= node.exclusiveMaximum) fail('exclusiveMaximum');
              if (node.multipleOf !== undefined && !Number.isInteger(value / node.multipleOf)) fail('multipleOf');
            });
          }
          if (name === 'array') {
            let array = z.array(node.items === undefined ? z.unknown() : yield* compile(node.items));
            if (node.minItems !== undefined) array = array.min(node.minItems);
            if (node.maxItems !== undefined) array = array.max(node.maxItems);
            return array;
          }
          const shape: Record<string, z.ZodType> = {};
          for (const [key, child] of Object.entries(node.properties ?? {}))
            Object.defineProperty(shape, key, {
              value: yield* compile(child),
              enumerable: true,
              configurable: true,
              writable: true,
            });
          const required = new Set(node.required ?? []);
          for (const [key, child] of Object.entries(shape)) if (!required.has(key)) shape[key] = child.optional();
          const additional =
            node.additionalProperties !== undefined && typeof node.additionalProperties !== 'boolean'
              ? yield* compile(node.additionalProperties)
              : undefined;
          let object: z.ZodType =
            node.additionalProperties === false
              ? z.strictObject(shape)
              : additional !== undefined
                ? z.object(shape).catchall(additional)
                : z.looseObject(shape);
          const requiredProperties = z.unknown().superRefine((value, context) => {
            if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
            // Zod omits this own key before catchall validation. Validate it without changing the input.
            if (additional !== undefined && Object.hasOwn(value, '__proto__') && !Object.hasOwn(shape, '__proto__')) {
              const checked = additional.safeParse(Reflect.get(value, '__proto__'));
              if (!checked.success)
                for (const issue of checked.error.issues)
                  context.addIssue({ ...issue, path: ['__proto__', ...issue.path] });
            }
            for (const key of required)
              if (!Object.hasOwn(value, key) || Reflect.get(value, key) === undefined)
                context.addIssue({ code: 'custom', path: [key], params: { keyword: 'required' }, message: 'required' });
          });
          // Presence does not declare a property or permit it under additionalProperties: false.
          // Copy own data only; inherited values cannot satisfy JSON Schema properties.
          object = z.preprocess(
            (value) =>
              value !== null && typeof value === 'object' && !Array.isArray(value)
                ? Object.assign(
                    Object.create(null) as Record<string, unknown>,
                    Object.fromEntries(Object.entries(value)),
                  )
                : value,
            object,
          );
          return requiredProperties.pipe(object);
        });
      const nonNull = types.find((name) => name !== 'null');
      const first = types[0];
      const result: z.ZodType =
        first === undefined
          ? z.unknown()
          : types.length === 1
            ? yield* typed(first)
            : nonNull === undefined
              ? z.null()
              : (yield* typed(nonNull)).nullable();
      // Zod's JSON Schema importer short-circuits enum/const siblings and literal object equality.
      // Keep every sibling constraint and JSON structural equality, including null-prototype data.
      const equality = z.unknown().superRefine((value, context) => {
        if (enumeration === undefined && constant === undefined) return;
        const key = jsonKey(value);
        if (enumeration !== undefined && !enumeration.has(key))
          context.addIssue({ code: 'custom', params: { keyword: 'enum' }, message: 'enum' });
        if (constant !== undefined && key !== constant)
          context.addIssue({ code: 'custom', params: { keyword: 'const' }, message: 'const' });
      });
      return equality.pipe(result);
    });
  const compiled = yield* compile(schema);
  const location = (issue: z.core.$ZodIssue, input: unknown): SchemaIssue => {
    let current = schema,
      value = input,
      schemaPath = '#',
      instancePath = '';
    for (const part of issue.path) {
      const node = nodeSchema.parse(current);
      const key = String(part);
      if (typeof part === 'number') {
        current = node.items;
        schemaPath += '/items';
      } else if (node.properties !== undefined && Object.hasOwn(node.properties, key)) {
        current = node.properties[key];
        schemaPath += `/properties/${encodeURIComponent(pointer(key).replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))}`;
      } else {
        current = node.additionalProperties;
        schemaPath += '/additionalProperties';
      }
      if ((value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) && node.required?.includes(key))
        return {
          instancePath,
          schemaPath: schemaPath.replace(/\/(properties\/[^/]+|additionalProperties)$/u, '') + '/required',
          keyword: 'required',
          missingProperty: key,
        };
      instancePath += `/${pointer(key)}`;
      value = value !== null && typeof value === 'object' ? Reflect.get(value, part) : undefined;
    }
    const keyword =
      issue.code === 'unrecognized_keys'
        ? 'additionalProperties'
        : issue.code === 'too_small'
          ? 'minItems'
          : issue.code === 'too_big'
            ? 'maxItems'
            : issue.code === 'custom' && typeof issue.params?.keyword === 'string'
              ? issue.params.keyword
              : 'type';
    return { instancePath, schemaPath: `${schemaPath}/${keyword}`, keyword };
  };
  const validate: SchemaValidator = Object.assign(
    (value: unknown) => {
      const result = compiled.safeParse(value);
      validate.errors = result.success ? null : result.error.issues.slice(0, 8).map((issue) => location(issue, value));
      return result.success;
    },
    { schema, errors: null as readonly SchemaIssue[] | null },
  );
  return validate;
});
