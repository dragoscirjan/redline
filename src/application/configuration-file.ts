import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, unlink, realpath, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Effect, Struct } from 'effect';
import { ConfigurationFailure, parseConfiguration, readConfigurationDocument } from './configuration.ts';

export const readConfigurationFile = Effect.fnUntraced(function* (path: string) {
  const resolved = yield* Effect.tryPromise(() => realpath(path));
  const { stored, parsed } = yield* readConfigurationDocument(resolved).pipe(Effect.timeout('30 seconds'));
  const effective = {
    ...Struct.omit(parsed, ['selectedCredentials']),
    run: Struct.renameKeys(parsed.run, {
      timeoutMs: 'timeout',
      maxRequestBytes: 'maxRequest',
      maxResponseBytes: 'maxResponse',
      maxConversationBytes: 'maxConversation',
    }),
    review: Struct.renameKeys(parsed.review, { timeoutIncrementMs: 'timeoutIncrement' }),
    model: {
      ...parsed.model,
      controls: {
        ...parsed.model.controls,
        limits: Struct.renameKeys(parsed.model.controls.limits, {
          timeoutMs: 'timeout',
          maxRequestBytes: 'maxRequest',
          maxResponseBytes: 'maxResponse',
          toolTimeoutMs: 'toolTimeout',
          maxToolResultBytes: 'maxToolResult',
        }),
      },
    },
  };
  return { path: resolved, stored, effective };
});

export const configurationKeys = Effect.fnUntraced(function* (key: string) {
  const keys = key.split('.');
  if (
    keys.length > 32 ||
    keys.some(
      (part) =>
        !/^[A-Za-z0-9_-]+$/u.test(part) ||
        ['__proto__', 'prototype', 'constructor', 'selectedCredentials'].includes(part),
    )
  )
    return yield* Effect.fail(new ConfigurationFailure('config-key-invalid', 'key'));
  return keys;
});

export const configurationValue = Effect.fnUntraced(function* (
  value: unknown,
  key: string,
): Effect.fn.Return<unknown, ConfigurationFailure> {
  let selected = value;
  for (const part of yield* configurationKeys(key)) {
    if (Array.isArray(selected) && !/^(0|[1-9][0-9]*)$/u.test(part))
      return yield* Effect.fail(new ConfigurationFailure('config-key-invalid', 'key'));
    if (selected === null || typeof selected !== 'object' || !Object.hasOwn(selected, part))
      return yield* Effect.fail(new ConfigurationFailure('config-key-not-found', 'key'));
    selected = Reflect.get(selected, part);
  }
  return selected;
});

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

export function configurationExists(path: string) {
  return Effect.tryPromise(() => lstat(path)).pipe(
    Effect.as(true),
    Effect.catchIf(
      (error) => hasCode(error.cause, 'ENOENT'),
      () => Effect.succeed(false),
    ),
  );
}

export function createConfiguration(path: string, value: unknown) {
  return saveConfiguration(path, value, false);
}

export const editConfiguration = Effect.fnUntraced(function* (path: string, key: string, value: unknown) {
  const document = yield* readConfigurationFile(path);
  const keys = yield* configurationKeys(key);
  let selected = document.stored;
  for (const [index, part] of keys.entries()) {
    if (selected === null || typeof selected !== 'object')
      return yield* Effect.fail(new ConfigurationFailure('config-key-invalid', 'key'));
    if (Array.isArray(selected) && (!/^(0|[1-9][0-9]*)$/u.test(part) || Number(part) > selected.length))
      return yield* Effect.fail(new ConfigurationFailure('config-key-invalid', 'key'));
    if (index === keys.length - 1) Reflect.set(selected, part, value);
    else {
      if (!Object.hasOwn(selected, part)) Reflect.set(selected, part, {});
      selected = Reflect.get(selected, part);
    }
  }
  yield* saveConfiguration(document.path, document.stored, true);
});

/** A hard link publishes a complete new file without replacing a concurrent target. */
const saveConfiguration = Effect.fnUntraced(function* (path: string, value: unknown, replace: boolean) {
  yield* parseConfiguration(value);
  const text = yield* Effect.try(() => JSON.stringify(value, null, 2) + '\n');
  if (Buffer.byteLength(text) > 1048576)
    return yield* Effect.fail(new ConfigurationFailure('config-file-too-large', 'configuration'));
  if (!replace) yield* Effect.tryPromise(() => mkdir(dirname(path), { recursive: true, mode: 0o700 }));
  const temporary = join(dirname(path), `.redline-${randomUUID()}.tmp`);
  return yield* Effect.acquireUseRelease(
    Effect.tryPromise(() => open(temporary, 'wx', 0o600)),
    (file) =>
      Effect.gen(function* () {
        yield* Effect.tryPromise((signal) => file.writeFile(text, { encoding: 'utf8', signal }));
        yield* Effect.tryPromise(() => file.sync());
        yield* Effect.tryPromise(() => file.close());
        if (replace) {
          yield* Effect.uninterruptible(Effect.tryPromise(() => rename(temporary, path)));
          return true;
        }
        return yield* Effect.tryPromise(() => link(temporary, path)).pipe(
          Effect.as(true),
          Effect.catchIf(
            (error) => hasCode(error.cause, 'EEXIST'),
            () => Effect.succeed(false),
          ),
          Effect.uninterruptible,
        );
      }),
    (file) =>
      Effect.tryPromise(() => file.close()).pipe(
        Effect.onExit(() =>
          Effect.tryPromise(() => unlink(temporary)).pipe(
            Effect.catchIf(
              (error) => hasCode(error.cause, 'ENOENT'),
              () => Effect.void,
            ),
          ),
        ),
      ),
  );
});
