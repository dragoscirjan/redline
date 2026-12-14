import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { compileZodSchema } from './schema.ts';

it('returns unsupported schemas as recoverable compilation failures', () => {
  const result = Effect.runSync(Effect.result(compileZodSchema({ type: ['object', 'string'] })));
  expect(result).toMatchObject({ _tag: 'Failure', failure: { message: 'Unsupported schema types' } });
});

it('compiles nested schema properties without changing validation behavior', () => {
  const validate = Effect.runSync(
    compileZodSchema({
      type: 'object',
      properties: { count: { type: 'integer', minimum: 1 } },
      required: ['count'],
      additionalProperties: false,
    }),
  );
  expect(validate({ count: 2 })).toBe(true);
  expect(validate({ count: 0 })).toBe(false);
  expect(validate.errors).toEqual([
    { instancePath: '/count', schemaPath: '#/properties/count/minimum', keyword: 'minimum' },
  ]);
});
