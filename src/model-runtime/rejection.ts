import { MODEL_REJECTION_SUBCODES, ModelFailure, type ModelRejection } from './types.ts';

/** Never accept provider messages, values or unknown property names as diagnostics. */
export function safeModelRejection(value: ModelRejection | undefined): ModelRejection | undefined {
  if (value === undefined || !MODEL_REJECTION_SUBCODES.includes(value.subcode)) return undefined;
  const path = (input: unknown): input is string =>
    typeof input === 'string' && input.length <= 512 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input);
  return {
    subcode: value.subcode,
    ...(path(value.missingProperty) ? { missingProperty: value.missingProperty } : {}),
    ...(path(value.path) ? { path: value.path } : {}),
    ...(path(value.schemaPath) ? { schemaPath: value.schemaPath } : {}),
    ...(typeof value.keyword === 'string' && /^[a-zA-Z]{1,32}$/u.test(value.keyword) ? { keyword: value.keyword } : {}),
  };
}

export function rejectNative(subcode: ModelRejection['subcode'], path?: string): never {
  throw new ModelFailure('invalid-response', undefined, {
    rejection: { subcode, ...(path === undefined ? {} : { path }) },
  });
}

/** Paths are caller-owned schema locations, never keys copied from native data. */
export function atResponsePath<T>(path: string, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (!(error instanceof ModelFailure) || error.code !== 'invalid-response') throw error;
    throw new ModelFailure(error.code, error.status, {
      ...(error.usage === undefined ? {} : { usage: error.usage }),
      ...(error.nativeFinish === undefined ? {} : { nativeFinish: error.nativeFinish }),
      rejection: {
        subcode: error.rejection?.subcode ?? 'native-shape',
        ...error.rejection,
        path: error.rejection?.path ?? path,
      },
    });
  }
}
