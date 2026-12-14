import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { createConfiguration, editConfiguration, readConfigurationFile } from './configuration-file.ts';
import { localConfiguration } from './configuration.fixture.ts';

it('reuses lazy file operations without replacing an edited configuration or leaving temporary files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'redline-configuration-'));
  const path = join(directory, 'configuration.json');
  try {
    const configuration = localConfiguration();
    const create = createConfiguration(path, configuration);
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await Effect.runPromise(create)).toBe(true);
    const read = readConfigurationFile(path);
    const edit = editConfiguration(path, 'model.model', 'changed-model');
    expect((await Effect.runPromise(read)).effective.model.model).toBe(configuration.model.model);
    await Effect.runPromise(edit);
    expect(await Effect.runPromise(create)).toBe(false);
    expect((await Effect.runPromise(read)).effective.model.model).toBe('changed-model');
    expect(await readdir(directory)).toEqual(['configuration.json']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
