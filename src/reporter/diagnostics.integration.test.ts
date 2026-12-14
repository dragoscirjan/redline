import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { parseReviewDocument } from '../review/document.ts';
import { formatCliReview as formatCliReviewEffect } from './cli/format.ts';
import { formatFileReview as formatFileReviewEffect } from './file/format.ts';
import { presentationFixture } from './review.fixture.ts';

const formatCliReview = (...args: Parameters<typeof formatCliReviewEffect>) =>
  Effect.runSync(formatCliReviewEffect(...args));
const formatFileReview = (...args: Parameters<typeof formatFileReviewEffect>) =>
  Effect.runSync(formatFileReviewEffect(...args));

it('persists and explains the exact token refusal without confusing tokens with account funds', async () => {
  const fixture = await presentationFixture(undefined, undefined, async (fixture) => {
    fixture.configuration.run.maxOutputTokens = 100;
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(document.usage).toMatchObject({ limits: { maxOutputTokens: 100 }, pendingOutputTokens: 0 });
    expect(document.records[0]?.attempts[0]).toMatchObject({
      modelRequests: 0,
      maxOutputTokens: 100,
      failure: {
        budget: { resource: 'output-tokens', unit: 'tokens', limit: 100, used: 10, reserved: 0, requested: 100 },
      },
    });
    for (const output of [
      formatCliReview(fixture.result.projection, { columns: 200 }),
      formatFileReview(fixture.result.projection).replaceAll('\\', ''),
    ]) {
      expect(output).toContain('Not started: 1');
      expect(output).toContain('10 / 100 tokens');
      expect(output).toContain('next response needs 100');
      expect(output).toContain('0 reserved for in-flight calls');
      expect(output).toContain('not an account-balance error');
      expect(output).toContain('Cost: unknown');
      expect(output).toContain('run.maxOutputTokens');
    }
  } finally {
    await fixture.close();
  }
});

it('explains response truncation and preserves its history when a retry also fails', async () => {
  const fixture = await presentationFixture(undefined, {
    reviewResponse: {
      choices: [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'length' }],
      usage: {
        prompt_tokens: 5,
        completion_tokens: 100,
        total_tokens: 105,
        completion_tokens_details: { reasoning_tokens: 100 },
      },
    },
  });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    for (const output of [
      formatCliReview(fixture.result.projection, { columns: 200 }),
      formatFileReview(fixture.result.projection).replaceAll('\\', ''),
    ]) {
      expect(output).toContain('Not started: 0. Started but incomplete: 1.');
      expect(output).toContain('at its 100-token cap');
      expect(output).toContain('reasoning, which used 100 tokens');
      expect(output).toContain('model.controls.maxOutputTokens');
    }
  } finally {
    await fixture.close();
  }
});

it('rejects misleading budget evidence but still accepts reports without new diagnostics', async () => {
  const fixture = await presentationFixture(undefined, undefined, async (fixture) => {
    fixture.configuration.run.maxOutputTokens = 100;
  });
  try {
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    for (const invalid of [{ unit: 'bytes' }, { reserved: 11 }, { used: 10.5 }, { scope: 'response' }]) {
      const changed = {
        ...document,
        records: document.records.map((record) => ({
          ...record,
          attempts: record.attempts.map((attempt) => ({
            ...attempt,
            failure: { ...attempt.failure, budget: { ...attempt.failure?.budget, ...invalid } },
          })),
        })),
      };
      expect(() => parseReviewDocument(changed)).toThrow('Inconsistent budget diagnostic');
    }
    const legacy = structuredClone(document);
    Reflect.deleteProperty(legacy.usage, 'limits');
    Reflect.deleteProperty(legacy.usage, 'pendingOutputTokens');
    for (const record of legacy.records)
      for (const attempt of record.attempts) {
        Reflect.deleteProperty(attempt, 'modelRequests');
        Reflect.deleteProperty(attempt, 'maxOutputTokens');
        if (attempt.failure !== undefined) Reflect.deleteProperty(attempt.failure, 'budget');
      }
    expect(parseReviewDocument(legacy).usage.limits).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

it('distinguishes a reported run overrun from a refused future request', async () => {
  const fixture = await presentationFixture(
    undefined,
    { reviewResponse: { usage: { prompt_tokens: 5, completion_tokens: 120, total_tokens: 125 } } },
    async (fixture) => {
      fixture.configuration.run.maxOutputTokens = 110;
    },
  );
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    for (const output of [
      formatCliReview(fixture.result.projection, { columns: 200 }),
      formatFileReview(fixture.result.projection).replaceAll('\\', ''),
    ]) {
      expect(output).toContain('Output exceeded the shared run limit: 130 / 110 tokens');
      expect(output).not.toContain('next response needs 0');
    }
  } finally {
    await fixture.close();
  }
});

it('identifies files blocked before review by an invalid startup response', async () => {
  const fixture = await presentationFixture(undefined, { chatFields: { content: '{}' } });
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(document.warmup?.gate).toBe('blocked');
    expect(document.records[0]?.attempts).toEqual([]);
    for (const output of [
      formatCliReview(fixture.result.projection, { columns: 200 }),
      formatFileReview(fixture.result.projection).replaceAll('\\', ''),
    ]) {
      expect(output).toContain('Not started: 1. Started but incomplete: 0.');
      expect(output).toContain('startup response did not match the required format');
      expect(output).toContain('No file reviews started');
      expect(output).not.toContain('Older reports may lack request counts');
    }
  } finally {
    await fixture.close();
  }
});

it('keeps excluded untracked files separate from omitted reviews in both reports', async () => {
  const fixture = await presentationFixture(
    undefined,
    undefined,
    async (fixture) => {
      await writeFile(join(fixture.repository, 'scratch.ts'), 'export const scratch = true;\n');
    },
    { kind: 'worktree', mode: 'all', untracked: false },
  );
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(document.coverage.capture?.excludedUntrackedFiles).toBe(1);
    expect(document.coverage.omittedFiles).toBe(0);
    for (const output of [
      formatCliReview(fixture.result.projection, { columns: 200 }),
      formatFileReview(fixture.result.projection).replaceAll('\\', ''),
    ]) {
      expect(output).toContain('1 untracked file was excluded. Use --untracked to review it.');
    }
  } finally {
    await fixture.close();
  }
});

it('explains coverage limits in plain language without presenting them as stopping errors', async () => {
  const fixture = await presentationFixture();
  try {
    if (fixture.result.projection === undefined) throw new Error('Missing projection');
    const cli = formatCliReview(fixture.result.projection, { columns: 200 });
    const markdown = formatFileReview(fixture.result.projection).replaceAll('\\', '');
    const document = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    for (const output of [cli, markdown]) {
      expect(output).toContain('Coverage limits, not stopping errors');
      expect(output).toContain('Simple relative imports');
      expect(output).toContain('every changed function or class');
      expect(output).toContain('Confirm findings and test proposed fixes before use.');
      expect(output).not.toContain('independently attested');
      expect(output).not.toContain('lexical discovery');
    }
    expect(document.limitations.find((item) => item.code === 'changed-symbol-coverage-unavailable')?.message).toContain(
      'every changed function or class',
    );
  } finally {
    await fixture.close();
  }
});
