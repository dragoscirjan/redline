import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { compileSchema as compileSchemaEffect, jsonBytes } from './schema.ts';

const compileSchema = (...args: Parameters<typeof compileSchemaEffect>) => Effect.runSync(compileSchemaEffect(...args));

describe('bounded JSON, unit', () => {
  it.each([
    { value: null, bytes: 4 },
    { value: true, bytes: 4 },
    { value: 12, bytes: 2 },
    { value: 'π', bytes: 4 },
    { value: '"\\\n', bytes: 8 },
    { value: [true, null, 1], bytes: 13 },
    { value: { a: 1, b: 'x' }, bytes: 15 },
  ])('returns the UTF-8 serialization size for $value', ({ value, bytes }) => {
    expect(jsonBytes(value, 1000)).toBe(bytes);
  });
  it('allows repeated acyclic values while counting each occurrence', () => {
    const shared = { n: 1 };
    expect(jsonBytes({ left: shared, right: shared }, 1000)).toBe(32);
    const large = { text: 'x'.repeat(100) };
    expect(() => jsonBytes({ first: large, second: large }, 200)).toThrow('byte-limit');
  });
  it('counts dense numeric arrays exactly at the byte limit', () => {
    expect(jsonBytes({ ids: Array(2500).fill(0) }, 5009)).toBe(5009);
    expect(jsonBytes(true, 4)).toBe(4);
    expect(jsonBytes(null, 4)).toBe(4);
  });
  it('bounds sparse arrays before serializing their empty slots', () => {
    const serialize = vi.spyOn(JSON, 'stringify');
    try {
      expect(() => jsonBytes(new Array(1_000_000), 100)).toThrow('byte-limit');
      expect(serialize).not.toHaveBeenCalled();
      expect(() => jsonBytes(new Array(3), 100)).toThrow('invalid-json');
      expect(jsonBytes([0, 1, 2], 7)).toBe(7);
    } finally {
      serialize.mockRestore();
    }
  });
  it('rejects true cycles rather than overflowing recursion', () => {
    const value: Record<string, unknown> = {};
    value.self = value;
    expect(() => jsonBytes(value, 1000)).toThrow('invalid-json');
  });
  it.each([undefined, NaN, Infinity, 1n, Symbol('not-json'), () => undefined, new Date(), new Map()])(
    'rejects non-JSON values: %s',
    (value) => {
      expect(() => jsonBytes(value, 1000)).toThrow('invalid-json');
    },
  );
  it('rejects over-deep JSON before serialization', () => {
    let value: unknown = 'leaf';
    for (let depth = 0; depth < 34; depth++) value = { value };
    expect(() => jsonBytes(value, 100_000)).toThrow('json-depth');
  });
  it('checks escaped byte expansion as well as raw text size', () => {
    expect(() => jsonBytes('"'.repeat(10), 15)).toThrow('byte-limit');
  });
});

describe('finite JSON Schema compiler, unit', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    title: 'Unit input',
    properties: {
      mode: { type: 'string', enum: ['safe', 'strict'] },
      tag: { type: 'string', const: 'fixed', minLength: 5, maxLength: 5 },
      values: {
        type: 'array',
        items: { type: 'integer', minimum: 0, maximum: 10, multipleOf: 2 },
        minItems: 1,
        maxItems: 2,
      },
      enabled: { type: 'boolean', description: 'Explicit choice', default: false, examples: [true] },
    },
    required: ['mode', 'tag', 'values', 'enabled'],
    additionalProperties: false,
  };
  it('validates object, enum, constant, array, boolean and numeric constraints without mutating inputs', () => {
    const validate = compileSchema(schema, 65_536);
    const input = { mode: 'strict', tag: 'fixed', values: [0, 10], enabled: false };
    expect(validate(input)).toBe(true);
    expect(input).toEqual({ mode: 'strict', tag: 'fixed', values: [0, 10], enabled: false });
    expect(validate({ mode: 'safe', tag: 'fixed', values: [2] })).toBe(false);
  });
  it.each([
    { mode: 'other' },
    { tag: 'longer' },
    { values: [] },
    { values: [-2] },
    { values: [12] },
    { values: [1] },
    { values: [0, 2, 4] },
    { enabled: 'true' },
    { extra: true },
  ])('rejects values outside the declared constraints: %j', (override) => {
    const validate = compileSchema(schema, 65_536);
    expect(validate({ mode: 'safe', tag: 'fixed', values: [2], enabled: true, ...override })).toBe(false);
  });
  it('validates schema-valued additional properties and exclusive number bounds', () => {
    const validate = compileSchema(
      { type: 'object', additionalProperties: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 2 } },
      4096,
    );
    expect(validate({ value: 1 })).toBe(true);
    expect(validate({ value: 0 })).toBe(false);
    expect(validate({ value: 2 })).toBe(false);
  });
  it('validates own __proto__ additional properties against their schema', () => {
    const validate = compileSchema({ type: 'object', additionalProperties: { type: 'number' } }, 4096);
    expect(validate(JSON.parse('{"__proto__":"bad"}'))).toBe(false);
    expect(validate(JSON.parse('{"__proto__":1}'))).toBe(true);
  });
  it('treats an optional constructor as absent unless supplied as own data', () => {
    const validate = compileSchema({ type: 'object', properties: { constructor: { type: 'string' } } }, 4096);
    expect(validate({})).toBe(true);
    expect(validate({ constructor: 'value' })).toBe(true);
    expect(validate({ constructor: 1 })).toBe(false);
  });
  it('does not accept inherited properties as required source data', () => {
    const validate = compileSchema(
      { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] },
      4096,
    );
    expect(validate(Object.create({ value: 'inherited' }))).toBe(false);
  });
  it.each(['$ref', '$defs', '$id', 'pattern', 'patternProperties', 'format', 'oneOf', 'anyOf', 'allOf'])(
    'rejects unsupported keywords without resolving them: %s',
    (keyword) => {
      expect(() => compileSchema({ type: 'object', [keyword]: 'https://never-fetch.invalid/schema' }, 4096)).toThrow(
        'unsupported-schema',
      );
    },
  );
  it.each([
    true,
    [],
    { type: 'object', properties: [] },
    { type: 'object', required: 'not-an-array' },
    { type: 'string', minLength: -1 },
    { type: 'object', $schema: 'http://json-schema.org/draft-07/schema#' },
  ])('rejects invalid schemas or unsupported dialects: %j', (value) => {
    expect(() => compileSchema(value, 4096)).toThrow('MCP');
  });
  it('preserves JSON Schema equality, sibling constraints, Unicode lengths, and required unconstrained properties', () => {
    const constant = compileSchema(
      { type: 'object', const: { value: 1 }, properties: { value: { type: 'number', minimum: 2 } } },
      4096,
    );
    expect(constant({ value: 1 })).toBe(false);
    const enumeration = compileSchema({ enum: [{ ok: true }, [1, 2]] }, 4096);
    expect(enumeration(Object.assign(Object.create(null), { ok: true }))).toBe(true);
    expect(enumeration([1, 2])).toBe(true);
    expect(enumeration({ ok: false })).toBe(false);
    const unicode = compileSchema({ type: 'string', minLength: 1, maxLength: 1 }, 4096);
    expect(unicode('😀')).toBe(true);
    expect(unicode('😀x')).toBe(false);
    const required = compileSchema({ type: 'object', properties: { value: {} }, required: ['value'] }, 4096);
    expect(required({ value: null })).toBe(true);
    expect(required({})).toBe(false);
  });
  it('reports missing lone-surrogate property names without throwing', () => {
    const validate = compileSchema(
      { type: 'object', properties: { '\ud800': { type: 'string' } }, required: ['\ud800'] },
      4096,
    );
    expect(validate({})).toBe(false);
    expect(validate.errors).toMatchObject([{ keyword: 'required', missingProperty: '\ud800' }]);
  });
  it.each([{ const: {} }, { enum: [{}] }])('compares original own data for %j', (constraint) => {
    const validate = compileSchema({ type: 'object', ...constraint }, 4096);
    expect(validate(JSON.parse('{"__proto__":1}'))).toBe(false);
    expect(validate({})).toBe(true);
  });
  it('compares JSON zero values and object key order structurally', () => {
    const validate = compileSchema({ const: { a: 0, b: [0] } }, 4096);
    expect(validate({ b: [-0], a: -0 })).toBe(true);
    expect(() => compileSchema({ enum: [0, -0] }, 4096)).toThrow('invalid-schema');
  });
  it('rejects duplicate enum members as invalid schemas', () => {
    expect(() => compileSchema({ enum: [{ ok: true }, { ok: true }] }, 4096)).toThrow('invalid-schema');
  });
  it.each([undefined, true, { type: 'number' }])(
    'accepts required undeclared fields with additionalProperties %j',
    (additionalProperties) => {
      const validate = compileSchema(
        {
          type: 'object',
          required: ['value'],
          ...(additionalProperties === undefined ? {} : { additionalProperties }),
        },
        4096,
      );
      expect(validate({ value: 1 })).toBe(true);
      expect(validate({})).toBe(false);
      expect(validate({ value: 'bad' })).toBe(typeof additionalProperties !== 'object');
    },
  );
  it('preserves reserved-name and required-undeclared-property rejection', () => {
    const schema = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"type":"string"},"constructor":{"type":"string"}},"required":["__proto__","constructor"],"additionalProperties":false}',
    );
    const validate = compileSchema(schema, 4096);
    expect(validate(JSON.parse('{"__proto__":"value","constructor":"value"}'))).toBe(false);
    expect(validate({ constructor: 'value' })).toBe(false);
    expect(() => compileSchema({ type: 'object', required: ['value'], additionalProperties: false }, 4096)).toThrow(
      'invalid-schema',
    );
  });
  it('bounds schema bytes and the number of schema nodes', () => {
    expect(() => compileSchema({ type: 'object', description: 'x'.repeat(1000) }, 100)).toThrow('byte-limit');
    const properties = Object.fromEntries(Array.from({ length: 2049 }, (_, index) => [`v${index}`, {}]));
    expect(() => compileSchema({ type: 'object', properties }, 65_536)).toThrow('invalid-schema');
  });
});
