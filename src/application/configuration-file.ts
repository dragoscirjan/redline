import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, unlink, realpath, rename } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { readCapturedText } from '../revision-source/files.ts';
import { ConfigurationFailure, parseConfiguration } from './configuration.ts';

export async function readConfigurationFile(path: string) {
  const resolved = await realpath(path);
  const raw = await readCapturedText(dirname(resolved), basename(resolved), 1048576, AbortSignal.timeout(30_000));
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    throw new ConfigurationFailure('config-json-invalid', 'configuration');
  }
  const effective = { ...parseConfiguration(stored) };
  Reflect.deleteProperty(effective, 'selectedCredentials');
  return { path: resolved, stored, effective };
}

export function configurationKeys(key: string): string[] {
  const keys = key.split('.');
  if (
    keys.length > 32 ||
    keys.some(
      (part) =>
        !/^[A-Za-z0-9_-]+$/u.test(part) ||
        ['__proto__', 'prototype', 'constructor', 'selectedCredentials'].includes(part),
    )
  )
    throw new ConfigurationFailure('config-key-invalid', 'key');
  return keys;
}

export function configurationValue(value: unknown, key: string): unknown {
  let selected = value;
  for (const part of configurationKeys(key)) {
    if (Array.isArray(selected) && !/^(0|[1-9][0-9]*)$/u.test(part))
      throw new ConfigurationFailure('config-key-invalid', 'key');
    if (selected === null || typeof selected !== 'object' || !Object.hasOwn(selected, part))
      throw new ConfigurationFailure('config-key-not-found', 'key');
    selected = Reflect.get(selected, part);
  }
  return selected;
}

export async function configurationExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

export async function createConfiguration(path: string, value: unknown): Promise<boolean> {
  return saveConfiguration(path, value, false);
}

export async function editConfiguration(path: string, key: string, value: unknown): Promise<void> {
  const document = await readConfigurationFile(path);
  const keys = configurationKeys(key);
  let selected = document.stored;
  for (const [index, part] of keys.entries()) {
    if (selected === null || typeof selected !== 'object') throw new ConfigurationFailure('config-key-invalid', 'key');
    if (Array.isArray(selected) && (!/^(0|[1-9][0-9]*)$/u.test(part) || Number(part) > selected.length))
      throw new ConfigurationFailure('config-key-invalid', 'key');
    if (index === keys.length - 1) Reflect.set(selected, part, value);
    else {
      if (!Object.hasOwn(selected, part)) Reflect.set(selected, part, {});
      selected = Reflect.get(selected, part);
    }
  }
  await saveConfiguration(document.path, document.stored, true);
}

/** A hard link publishes a complete new file without replacing a concurrent target. */
async function saveConfiguration(path: string, value: unknown, replace: boolean): Promise<boolean> {
  parseConfiguration(value);
  const text = JSON.stringify(value, null, 2) + '\n';
  if (Buffer.byteLength(text) > 1048576) throw new ConfigurationFailure('config-file-too-large', 'configuration');
  if (!replace) await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.redline-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(text, 'utf8');
    await file.sync();
    await file.close();
    if (replace) {
      await rename(temporary, path);
      return true;
    }
    try {
      await link(temporary, path);
      return true;
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
      throw error;
    }
  } finally {
    await file.close();
    await unlink(temporary).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    });
  }
}
