import { object } from '../../contracts.ts';
import { ModelFailure, type JsonObject } from '../../types.ts';

/** OpenAI's strict format is narrower than the shared portable JSON Schema subset. */
export function validateStrictSchema(schema: JsonObject): void {
  const visit = (value: unknown, root = false): void => {
    const node = object(value, 'invalid-request');
    const types = Array.isArray(node.type) ? node.type : [node.type];
    if (root && node.type !== 'object') throw new ModelFailure('invalid-request');
    if (types.includes('object') || node.properties !== undefined) {
      const properties = object(node.properties, 'invalid-request');
      const names = Object.keys(properties);
      const required = node.required;
      if (
        node.additionalProperties !== false ||
        !Array.isArray(required) ||
        required.length !== names.length ||
        new Set(required).size !== names.length ||
        names.some((name) => !required.includes(name))
      )
        throw new ModelFailure('invalid-request');
      for (const child of Object.values(properties)) visit(child);
    }
    if (types.includes('array') && (node.items === undefined || typeof node.items === 'boolean')) {
      throw new ModelFailure('invalid-request');
    }
    if (node.items !== undefined && typeof node.items !== 'boolean') visit(node.items);
  };
  // The shared compiler has already applied schema depth/node/keyword bounds.
  visit(schema, true);
}
