import type { ValidateFunction } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { McpFailure, record } from './contracts.ts';

/** Reject cycles, non-JSON values and excessive depth before stringify or recursive SDK validation. */
export function jsonBytes(value: unknown, limit: number): number {
  const stack: { value: unknown; depth: number; exit?: boolean }[] = [{ value, depth: 0 }];
  const ancestors = new Set<object>();
  let size = 0;
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;
    const item = entry.value;
    if (entry.exit) {
      if (typeof item === 'object' && item !== null) ancestors.delete(item);
      continue;
    }
    if (entry.depth > 32) throw new McpFailure('json-depth');
    if (typeof item === 'string') {
      if (Buffer.byteLength(item) > limit) throw new McpFailure('byte-limit');
      size += Buffer.byteLength(JSON.stringify(item));
    } else if (item === null) size += 4;
    else if (typeof item === 'boolean') size += item ? 4 : 5;
    else if (typeof item === 'number' && Number.isFinite(item)) size += Buffer.byteLength(JSON.stringify(item));
    else if (typeof item === 'object' && item !== null) {
      if (ancestors.has(item)) throw new McpFailure('invalid-json');
      ancestors.add(item);
      stack.push({ value: item, depth: entry.depth, exit: true });
      const proto: unknown = Object.getPrototypeOf(item);
      if (!Array.isArray(item) && proto !== Object.prototype && proto !== null) throw new McpFailure('invalid-json');
      if (Array.isArray(item) && item.length > Math.floor((limit - 1) / 2)) throw new McpFailure('byte-limit');
      const entries = Object.entries(item);
      if (
        Array.isArray(item) &&
        (entries.length !== item.length || entries.some(([key], index) => key !== String(index)))
      )
        throw new McpFailure('invalid-json');
      size += 2 + Math.max(0, entries.length - 1);
      if (entries.length > limit) throw new McpFailure('byte-limit');
      for (const [key, child] of entries) {
        if (!Array.isArray(item)) size += Buffer.byteLength(JSON.stringify(key)) + 1;
        stack.push({ value: child, depth: entry.depth + 1 });
      }
    } else throw new McpFailure('invalid-json');
    if (size > limit) throw new McpFailure('byte-limit');
  }
  const bytes = Buffer.byteLength(JSON.stringify(value));
  if (bytes > limit) throw new McpFailure('byte-limit');
  return bytes;
}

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

/** A deliberately finite JSON Schema 2020-12 subset, with no references, regexes or executable extensions. */
export function compileSchema(schema: unknown, limit: number): ValidateFunction {
  jsonBytes(schema, limit);
  let nodes = 0;
  const visit = (value: unknown, depth: number): void => {
    if (depth > 16 || ++nodes > 2048 || value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new McpFailure('invalid-schema');
    }
    for (const [key, item] of Object.entries(value)) {
      if (!keywords.has(key)) throw new McpFailure('unsupported-schema');
      if (key === '$schema' && item !== 'https://json-schema.org/draft/2020-12/schema')
        throw new McpFailure('unsupported-schema');
      if (key === 'properties') {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) throw new McpFailure('invalid-schema');
        for (const child of Object.values(item)) visit(child, depth + 1);
      } else if (key === 'items' || (key === 'additionalProperties' && typeof item !== 'boolean'))
        visit(item, depth + 1);
    }
  };
  visit(schema, 0);
  try {
    // A fresh schema namespace prevents server-selected identifiers from sharing compiled validators.
    const ajv = new Ajv2020({ strict: true, allErrors: false, validateFormats: false, ownProperties: true });
    return ajv.compile(record(schema));
  } catch {
    throw new McpFailure('invalid-schema');
  }
}
