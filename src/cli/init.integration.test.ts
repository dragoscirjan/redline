import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtinProviders } from '@earendil-works/pi-ai/providers/all';
import { expect, it, vi } from 'vitest';
import { main } from './main.ts';

interface ProviderOption {
  value: string | number;
  label?: string;
  hint?: string;
  disabled?: boolean;
}
interface ProviderSearch {
  message: string;
  options: ProviderOption[];
  initialValue?: string | number;
  placeholder?: string;
  filter?: (search: string, option: ProviderOption) => boolean;
}
const ui = vi.hoisted(() => ({
  autocomplete: vi.fn<(options: ProviderSearch) => Promise<string | number | symbol>>(),
  select:
    vi.fn<
      (options: { message: string; options: { value: string; disabled?: boolean }[] }) => Promise<string | symbol>
    >(),
  text: vi.fn<(options: { message: string; defaultValue?: string }) => Promise<string | symbol>>(),
  confirm: vi.fn<() => Promise<boolean | symbol>>(),
}));
vi.mock('@clack/prompts', () => ({ ...ui, isCancel: (value: unknown) => typeof value === 'symbol' }));

async function terminal(home: string, args: string[] = ['init'], environment: NodeJS.ProcessEnv = {}) {
  const descriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  try {
    return await main(args, { ...environment, HOME: home, USERPROFILE: home });
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
    if (descriptor) Object.defineProperty(process.stdin, 'isTTY', descriptor);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
  }
}

it.each([
  { provider: 'local', endpoint: 'http://127.0.0.1:1/v1', reference: null, confirm: true },
  { provider: 'local', endpoint: 'http://127.0.0.1:1/v1', reference: null, confirm: false },
  { provider: 'openai', endpoint: 'https://api.openai.com/v1', reference: 'OPENAI_API_KEY', confirm: true },
  { provider: 'openrouter', endpoint: 'https://openrouter.ai/api/v1', reference: 'OPENROUTER_API_KEY', confirm: true },
])('guides $provider setup with confirmation=$confirm and only local endpoint input', async (choice) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-guided-'));
  ui.autocomplete.mockReset().mockResolvedValueOnce(choice.provider).mockResolvedValue(-1);
  ui.select.mockReset().mockResolvedValue('none');
  ui.text.mockReset().mockImplementation(async (options) => {
    if (/endpoint/iu.test(options.message)) return 'http://127.0.0.1:1/v1';
    if (/model/iu.test(options.message)) return 'selected-model';
    if (/credential/iu.test(options.message)) return options.defaultValue ?? 'LOCAL_MODEL_KEY';
    throw new Error('Unexpected text input');
  });
  ui.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(choice.confirm);
  try {
    expect(await terminal(home)).toBe(0);
    const stored = await readFile(join(home, '.config/redline/redline.json'), 'utf8').then(
      (text: string) => JSON.parse(text),
      (error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
        throw error;
      },
    );
    const binding = stored?.bindings[0] ?? null;
    expect(binding?.provider ?? null).toBe(choice.confirm ? choice.provider : null);
    expect(binding?.baseURL ?? null).toBe(choice.confirm ? choice.endpoint : null);
    expect(binding?.model ?? null).toBe(choice.confirm ? 'selected-model' : null);
    expect(binding?.capabilities.tools ?? null).toBe(choice.confirm ? true : null);
    expect(binding?.credential.reference ?? null).toBe(choice.confirm ? choice.reference : null);
    const endpointInputs = ui.text.mock.calls.filter(([options]) => /endpoint/iu.test(options.message));
    expect(endpointInputs.length).toBe(choice.provider === 'local' ? 1 : 0);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each(['provider', 'endpoint', 'model', 'tools'])(
  'cancels during %s selection without creating a file',
  async (stage) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-cancel-'));
    const cancelled = Symbol('cancelled');
    ui.autocomplete
      .mockReset()
      .mockResolvedValueOnce(stage === 'provider' ? cancelled : stage === 'model' ? 'deepseek' : 'local')
      .mockResolvedValue(cancelled);
    ui.select.mockReset().mockResolvedValue('none');
    ui.text.mockReset().mockResolvedValue(stage === 'endpoint' ? cancelled : 'local-value');
    ui.confirm.mockReset().mockResolvedValue(cancelled);
    try {
      expect(await terminal(home)).toBe(0);
      await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it('lists the SDK API-key provider catalog without adding engine APIs', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-catalog-menu-'));
  ui.autocomplete.mockReset().mockResolvedValue(Symbol('cancelled'));
  try {
    expect(await terminal(home)).toBe(0);
    const options = ui.autocomplete.mock.calls[0]![0].options;
    const expected = builtinProviders()
      .filter((provider) => provider.auth.apiKey !== undefined)
      .map((provider) => provider.id);
    expect(options.map((option) => option.value)).toEqual(['local', ...expected]);
    expect(options.find((option) => option.value === 'deepseek')?.disabled).toBe(false);
    expect(options.find((option) => option.value === 'anthropic')?.disabled).toBe(true);
    expect(options.some((option) => option.value === 'openai-codex')).toBe(false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each(['deepseek', 'groq'])(
  'selects a bundled %s model before asking for the credential reference',
  async (provider) => {
    const home = await mkdtemp(join(tmpdir(), 'redline-model-picker-'));
    const expected = builtinProviders()
      .find((entry) => entry.id === provider)!
      .getModels()[0]!;
    const order: string[] = [];
    ui.autocomplete.mockReset().mockImplementation(async (prompt) => {
      if (prompt.message === 'LLM provider') {
        order.push('provider');
        return provider;
      }
      order.push('model');
      return prompt.options.find((option) => option.hint === expected.id)?.value ?? -1;
    });
    ui.text.mockReset().mockImplementation(async (prompt) => {
      if (/credential/iu.test(prompt.message)) {
        order.push('credential');
        return prompt.defaultValue ?? 'SELECTED_MODEL_KEY';
      }
      order.push('manual-model');
      return 'typed-model-should-not-be-needed';
    });
    ui.confirm.mockReset().mockResolvedValue(true);
    try {
      expect(await terminal(home)).toBe(0);
      const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
      expect(stored.bindings[0].model).toBe(expected.id);
      expect(stored.bindings[0].driver).toBe('openai');
      expect(order).toEqual(['provider', 'model', 'credential']);
      const prompt = ui.autocomplete.mock.calls[1]?.[0];
      const option = prompt?.options.find((entry) => entry.hint === expected.id);
      expect(option?.label).toBe(expected.name);
      expect(prompt?.filter?.(expected.id.toUpperCase(), option!)).toBe(true);
      expect(prompt?.filter?.(expected.name.toUpperCase(), option!)).toBe(true);
      expect(
        prompt?.options.filter((entry) => prompt.filter?.('NO_SUCH_MODEL_123', entry)).map((entry) => entry.value),
      ).toEqual([-1]);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);

it.each([
  ['  DEEP  ', ['deepseek']],
  ['moonshotai-cn', ['moonshotai-cn']],
  ['Local', ['local']],
  ['Anthropic', ['anthropic']],
  ['NO_SUCH_PROVIDER_123', []],
] as const)('filters provider choices by name or ID for %s', async (query, expected) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-provider-filter-'));
  ui.autocomplete.mockReset().mockResolvedValue(Symbol('cancelled'));
  ui.select.mockReset().mockResolvedValue(Symbol('cancelled'));
  try {
    expect(await terminal(home)).toBe(0);
    const prompt = ui.autocomplete.mock.calls[0]?.[0];
    expect(prompt?.initialValue).toBe('local');
    expect(prompt?.placeholder).toMatch(/filter|search/iu);
    const matches = (prompt?.options ?? []).filter((option) => prompt?.filter?.(query, option));
    expect(matches.map((option) => option.value)).toEqual([...expected]);
    expect((prompt?.options ?? []).filter((option) => prompt?.filter?.('', option))).toEqual(prompt?.options);
    expect(prompt?.options.find((option) => option.value === 'anthropic')?.disabled).toBe(true);
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it.each(['true', '1'])('does not prompt on a TTY when CI=%s', async (ci) => {
  const home = await mkdtemp(join(tmpdir(), 'redline-ci-tty-'));
  ui.autocomplete.mockReset().mockRejectedValue(new Error('CI must not prompt'));
  ui.select.mockReset().mockRejectedValue(new Error('CI must not prompt'));
  ui.text.mockReset().mockRejectedValue(new Error('CI must not prompt'));
  ui.confirm.mockReset().mockRejectedValue(new Error('CI must not prompt'));
  try {
    expect(
      await terminal(home, ['init', '--endpoint', 'http://127.0.0.1:1/v1', '--model', 'installed-model'], { CI: ci }),
    ).toBe(0);
    expect(ui.autocomplete).not.toHaveBeenCalled();
    expect(ui.select).not.toHaveBeenCalled();
    expect(ui.text).not.toHaveBeenCalled();
    expect(ui.confirm).not.toHaveBeenCalled();
    const stored = JSON.parse(await readFile(join(home, '.config/redline/redline.json'), 'utf8'));
    expect(stored.bindings[0].model).toBe('installed-model');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('reports missing unattended inputs instead of prompting on a CI TTY', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-ci-missing-'));
  ui.autocomplete.mockReset().mockRejectedValue(new Error('CI must not prompt'));
  try {
    expect(await terminal(home, ['init'], { CI: 'true' })).toBe(2);
    expect(ui.autocomplete).not.toHaveBeenCalled();
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('keeps ordinary TTY prompting when CI is explicitly false', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-ci-false-'));
  ui.autocomplete.mockReset().mockResolvedValue(Symbol('cancelled'));
  try {
    expect(await terminal(home, ['init'], { CI: 'false' })).toBe(0);
    expect(ui.autocomplete).toHaveBeenCalledTimes(1);
    await expect(readFile(join(home, '.config/redline/redline.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('warns about an existing target before starting any prompt', async () => {
  const home = await mkdtemp(join(tmpdir(), 'redline-existing-guided-'));
  const path = join(home, 'existing.json');
  await writeFile(path, 'keep these bytes');
  ui.autocomplete.mockReset().mockRejectedValue(new Error('Existing targets must not prompt'));
  ui.select.mockReset().mockRejectedValue(new Error('Existing targets must not prompt'));
  try {
    expect(await terminal(home, ['init', '--config', path])).toBe(0);
    expect(await readFile(path, 'utf8')).toBe('keep these bytes');
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
