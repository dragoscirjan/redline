import { watch, writeFileSync } from 'node:fs';
import * as fileSystem from 'node:fs/promises';
import { mkdir, readFile, readdir, writeFile, rm, symlink, cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Effect } from 'effect';
import { expect, it, vi } from 'vitest';
import { McpClient } from '../mcp/client.ts';
import { parseReviewDocument } from '../review/document.ts';
import { finding } from '../review/report.fixture.ts';
import { graphReferenceDigest } from '../review/report.ts';
import { ReviewWriter } from '../review/writer.ts';
import { createLocalReviewLayer } from './composition.ts';
import { loadConfiguration } from './configuration.ts';
import { reviewFixture, runReviewFixture as run } from './review.fixture.ts';
import { ReviewApplication, type ReviewProgressObserver } from './review.ts';

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return { ...original, link: vi.fn(original.link), open: vi.fn(original.open) };
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'uses the single configured model and credential for warmup, review and tool continuations through %s',
  async (protocol) => {
    const fixture = await reviewFixture();
    fixture.configuration.model.protocol = protocol;
    fixture.configuration.model.model = 'one-model-for-all-phases';
    Object.assign(fixture.configuration.model.controls, { maxOutputTokens: 321 });
    try {
      expect((await run(fixture)).status).toBe('completed');
      expect(fixture.modelRequests).toHaveLength(3);
      for (const request of fixture.modelRequests) {
        expect(request.model).toBe('one-model-for-all-phases');
        expect(request[protocol === 'openai-responses' ? 'max_output_tokens' : 'max_completion_tokens']).toBe(321);
      }
      expect(fixture.authorizations).toEqual([
        'Bearer synthetic-selected-token',
        'Bearer synthetic-selected-token',
        'Bearer synthetic-selected-token',
      ]);
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.runtime.bindings).toEqual([
        {
          id: fixture.configuration.model.id,
          driver: 'openai',
          protocol,
          provider: fixture.configuration.model.provider,
          model: 'one-model-for-all-phases',
        },
      ]);
    } finally {
      await fixture.close();
    }
  },
);

it('completes a captured-source review without MCP or an indexing provider', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewToolName: 'capture_read_file',
    reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
  });
  fixture.configuration.mcp = [];
  try {
    expect((await run(fixture)).status).toBe('completed');
    expect(fixture.calls).toEqual([]);
    const warmup = JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'));
    expect(warmup).toMatchObject({ gate: 'ready', indexing: { mode: 'disabled', provider: null } });
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
    expect(review.usage.toolCalls).toBe(1);
  } finally {
    await fixture.close();
  }
});

it.each([20, 50])(
  'completes %s files with default quotas, tool continuations, retries and unknown usage',
  (files) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const calls = new Map<string, number>();
          const fixture = yield* Effect.acquireRelease(
            Effect.promise(() =>
              reviewFixture(undefined, {
                reviewToolName: 'capture_read_file',
                reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
                reviewResponse: { usage: undefined },
                candidateForRequest: (_request, fileId) => {
                  const count = (calls.get(fileId) ?? 0) + 1;
                  calls.set(fileId, count);
                  return {
                    version: 4,
                    fileId,
                    outcome: count === 2 ? 'invalid' : 'clean',
                    findings: [],
                    contextRequests: [],
                  };
                },
              }),
            ),
            (resource) => Effect.promise(() => resource.close()),
          );
          Object.assign(fixture.configuration, {
            run: {},
            review: {},
            mcp: [],
            model: { ...fixture.configuration.model, controls: {} },
          });
          for (let index = 1; index < files; index++)
            yield* Effect.promise(() =>
              writeFile(join(fixture.repository, `file-${index}.ts`), `export const value = ${index};\n`),
            );
          fixture.git('add', '.');
          fixture.git('commit', '--quiet', '-m', 'large review');
          fixture.head = fixture.git('rev-parse', 'HEAD');
          expect((yield* Effect.promise(() => run(fixture))).status).toBe('completed');
          const report = parseReviewDocument(
            JSON.parse(
              yield* Effect.promise(() => readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
            ),
          );
          expect(report.coverage).toMatchObject({ complete: true, reviewedFiles: files, omittedFiles: 0 });
          expect(report.records).toHaveLength(files);
          expect(
            report.records.map((record) => ({ outcome: record.outcome, attempts: record.attempts.length })),
          ).toEqual(Array.from({ length: files }, () => ({ outcome: 'clean', attempts: 2 })));
          expect(
            report.records.every((record) => record.attempts.every((attempt) => attempt.timeoutMs === 300000)),
          ).toBe(true);
          expect(report.usage).toMatchObject({
            limits: { timeoutMs: 7200000, maxConversationBytes: 8388608 },
            modelCalls: 1 + 3 * files,
            toolCalls: files,
            unknownModelCalls: 3 * files,
            pendingModelCalls: 0,
            usage: { outputTokens: null },
          });
          expect(report.usage.reservedOutputTokens).toBe(10 + 3 * files * 100000);
          expect(report.usage.limits).not.toHaveProperty('maxOutputTokens');
          expect(report.usage.limits).not.toHaveProperty('maxModelCalls');
        }),
      ),
    ),
  30000,
);

it('reviews an admitted 138512-byte file with captured tools and larger static context', () => {
  const prefix = 'import { related } from "./related.js";\ntwo\nreturn retry(request);\n';
  const paddingBytes = 138512 - Buffer.byteLength(prefix);
  const source = prefix + '// padding\n'.repeat(Math.floor(paddingBytes / 11)) + 'x'.repeat(paddingBytes % 11);
  return Effect.runPromise(
    Effect.acquireUseRelease(
      Effect.tryPromise(() =>
        reviewFixture(undefined, {
          baseFiles: {
            'run.ts': source.replace('retry(request)', 'request'),
            'related.ts': 'export const related = true;\n' + '// padding\n'.repeat(13000),
          },
          reviewToolName: 'capture_read_file',
          reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
        }),
      ),
      (fixture) =>
        Effect.gen(function* () {
          fixture.configuration.mcp = [];
          Object.assign(fixture.configuration.model.controls.limits, { maxRequest: 1000000 });
          fixture.configuration.run.maxConversation = 3000000;
          yield* Effect.tryPromise(() => writeFile(join(fixture.repository, 'run.ts'), source));
          fixture.git('add', 'run.ts');
          fixture.git('commit', '--quiet', '-m', 'larger review source');
          fixture.head = fixture.git('rev-parse', 'HEAD');
          const result = yield* Effect.tryPromise(() => run(fixture));
          const raw = yield* Effect.tryPromise(() =>
            readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'),
          );
          const report = parseReviewDocument(JSON.parse(raw));
          expect(result.status).toBe('completed');
          expect(report.coverage).toMatchObject({
            reviewedFiles: 1,
            omittedFiles: 0,
            capture: { omittedSourceFiles: 0 },
          });
          expect(report.usage.toolCalls).toBe(1);
          expect(fixture.modelRequests).toHaveLength(3);
          expect(JSON.stringify(fixture.modelRequests)).toContain('export const related = true;');
        }),
      (fixture) => Effect.promise(() => fixture.close()),
    ),
  );
});

it('completes sixty tool operations within a file allowance without a global count cap', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewToolName: 'capture_read_file',
    reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
    reviewToolBatchSize: () => 60,
  });
  fixture.configuration.mcp = [];
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.usage.toolCalls).toBe(60);
    expect(report.usage.limits).not.toHaveProperty('maxToolCalls');
    expect(report.records[0]?.attempts.at(-1)?.failure).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

it('keeps startup exhaustion visible when the independent warmup allowance is zero', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.warmup, { maxToolCalls: 0 });
  try {
    expect((await run(fixture)).status).toBe('failed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.warmup).toMatchObject({ gate: 'blocked', model: { failure: 'warmup-tool-calls' } });
    expect(report.coverage.complete).toBe(false);
    expect(report.usage).toMatchObject({ modelCalls: 0, toolCalls: 0, cancelled: false });
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'))).toEqual(report.warmup);
  } finally {
    await fixture.close();
  }
});

it('reports post-warmup catalog exhaustion as warmup preparation rather than a global cap', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.warmup, { maxToolCalls: 1 });
  try {
    expect((await run(fixture)).status).toBe('failed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.coverage).toMatchObject({ complete: false, reviewedFiles: 0, omittedFiles: 1 });
    expect(report.records[0]?.reason).toContain('warmup allowance used 1 of 1');
    expect(report.usage).toMatchObject({ modelCalls: 1, toolCalls: 1, cancelled: false });
  } finally {
    await fixture.close();
  }
});

it('keeps warmup and catalog operations independent of the file allowance', async () => {
  const fixture = await reviewFixture();
  Object.assign(fixture.configuration.warmup, { maxToolCalls: 2 });
  Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 1 });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.usage).toMatchObject({ modelCalls: 3, toolCalls: 3 });
    expect(report.coverage).toMatchObject({ reviewedFiles: 1, omittedFiles: 0 });
  } finally {
    await fixture.close();
  }
});

it.each([
  ['openai-chat-completions', 1],
  ['openai-chat-completions', 2],
  ['openai-responses', 1],
  ['openai-responses', 2],
] as const)('isolates file tool exhaustion through %s with concurrency %s', async (protocol, concurrency) => {
  const fixture = await reviewFixture(undefined, {
    reviewToolName: 'capture_read_file',
    reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
    reviewToolBatchSize: (_request, fileId) => (fileId === '000001' ? 2 : 1),
  });
  fixture.configuration.model.protocol = protocol;
  fixture.configuration.mcp = [];
  Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 1, concurrency });
  try {
    await writeFile(join(fixture.repository, 'other.ts'), 'export const other = 1;\n');
    fixture.git('add', 'other.ts');
    fixture.git('commit', '--quiet', '-m', 'second file');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.coverage).toMatchObject({ reviewedFiles: 1, omittedFiles: 1 });
    expect(review.records[0]?.attempts).toMatchObject([
      {
        outcome: 'omitted',
        failure: { code: 'budget-tool-calls', retryable: false, budget: { scope: 'file', limit: 1, used: 1 } },
      },
    ]);
    expect(review.records[0]?.attempts).toHaveLength(1);
    expect(review.records[1]?.attempts).toMatchObject([{ outcome: 'clean' }]);
    expect(review.usage).toMatchObject({ toolCalls: 2, cancelled: false });
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'shares a file allowance across corrective %s continuations instead of resetting it',
  async (protocol) => {
    const fixture = await reviewFixture(undefined, {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 1 },
      repeatReviewTools: true,
    });
    fixture.configuration.model.protocol = protocol;
    fixture.configuration.mcp = [];
    Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 1 });
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]?.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'conversation-tool', retryable: true } },
        {
          kind: 'correction',
          failure: { code: 'budget-tool-calls', retryable: false, budget: { scope: 'file', used: 1, limit: 1 } },
        },
      ]);
      expect(report.records[0]?.attempts).toHaveLength(2);
      expect(report.usage).toMatchObject({ modelCalls: 3, toolCalls: 1, cancelled: false });
    } finally {
      await fixture.close();
    }
  },
);

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'shares a file allowance across fresh %s retries after a dispatched tool',
  async (protocol) => {
    let requests = 0;
    const options: NonNullable<Parameters<typeof reviewFixture>[1]> = {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 3 },
      repeatReviewTools: true,
      onReviewRequest: () => {
        if (++requests === 2)
          options.reviewFailure = { status: 503, message: 'synthetic transient failure after tool' };
        else Reflect.deleteProperty(options, 'reviewFailure');
      },
    };
    const fixture = await reviewFixture(undefined, options);
    fixture.configuration.model.protocol = protocol;
    fixture.configuration.mcp = [];
    Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 1 });
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]?.attempts).toMatchObject([
        { kind: 'initial', modelRequests: 2, failure: { code: 'model-provider', retryable: true } },
        {
          kind: 'retry',
          failure: { code: 'budget-tool-calls', retryable: false, budget: { scope: 'file', used: 1, limit: 1 } },
        },
      ]);
      expect(report.records[0]?.attempts).toHaveLength(2);
      expect(report.usage).toMatchObject({ modelCalls: 4, toolCalls: 1, cancelled: false });
    } finally {
      await fixture.close();
    }
  },
);

it('executes an indexed native tool call and completes the original conversation without correction', async () => {
  const fixture = await reviewFixture(undefined, { reviewToolIndex: 0 });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
    expect(review.records[0]!.attempts).toHaveLength(1);
    expect(fixture.calls).toEqual(['echo']);
    // Two warmup observations and the one review dispatch share this ledger.
    expect(review.usage.toolCalls).toBe(3);
    expect(review.usage.modelCalls).toBe(3);
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'corrects a captured-tool range error in the same %s conversation with safe diagnostics',
  async (protocol) => {
    const fixture = await reviewFixture(undefined, {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: { path: 'run.ts', startLine: 3, endLine: 1 },
    });
    Object.assign(fixture.configuration.model, { protocol });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        {
          kind: 'initial',
          outcome: 'omitted',
          failure: {
            stage: 'conversation',
            code: 'conversation-tool',
            retryable: true,
            tool: { name: 'capture_read_file', code: 'invalid-line-range' },
          },
        },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(report.records[0]!.attempts).toHaveLength(2);
      expect(report.usage.modelCalls).toBe(3);
      expect(report.usage.toolCalls).toBe(3);
      expect(JSON.stringify(fixture.modelRequests[1]!.tools)).toContain('endLine must be >= startLine');
      expect(fixture.modelRequests.at(-1)).toHaveProperty('tools');
      const corrected = JSON.stringify(fixture.modelRequests.at(-1));
      expect(corrected).toContain('invalid-line-range');
      expect(corrected).toContain('review-tool');
      expect(corrected).toContain('endLine');
      expect(corrected).not.toContain('synthetic-selected-token');
      expect(fixture.calls).not.toContain('echo');
    } finally {
      await fixture.close();
    }
  },
);

it('honors and persists a configured retry allowance beyond five attempts', async () => {
  let requests = 0;
  const options: NonNullable<Parameters<typeof reviewFixture>[1]> = {
    reviewFailure: { status: 503, message: 'synthetic transient failure' },
    onReviewRequest: () => {
      if (++requests === 6) Reflect.deleteProperty(options, 'reviewFailure');
    },
  };
  const fixture = await reviewFixture(undefined, options);
  fixture.configuration.review.maxAttempts = 6;
  fixture.configuration.mcp = [];
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toHaveLength(6);
    expect(report.records[0]!.attempts.at(-1)).toMatchObject({ number: 6, kind: 'retry', outcome: 'clean' });
    expect(report.usage.modelCalls).toBe(7);
  } finally {
    await fixture.close();
  }
});

it('honors an owner-selected 50-minute request timeout beyond the former two-minute ceiling', async () => {
  let signalEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    signalEntered = resolve;
  });
  const fixture = await reviewFixture(undefined, { delayReviewMs: 180000, onReviewRequest: () => signalEntered() });
  Object.assign(fixture.configuration.model.controls.limits, { timeout: 3000000 });
  fixture.configuration.run.timeout = 6000000;
  fixture.configuration.mcp = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let pending: ReturnType<typeof run> | undefined;
  try {
    pending = run(fixture);
    void pending.catch(() => undefined);
    await Promise.race([
      entered,
      pending.then(() => {
        throw new Error('Review ended before model request');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(180000);
    expect((await pending).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts[0]!.timeoutMs).toBe(3000000);
  } finally {
    vi.useRealTimers();
    await pending?.catch(() => undefined);
    await fixture.close();
  }
});

it('keeps captured-tool access in an active review after the client was created over two minutes ago', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewToolName: 'capture_search',
    reviewToolArguments: { query: 'retry', limit: 1500 },
  });
  fixture.configuration.mcp = [];
  const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() - 130000);
  let mcp: McpClient;
  try {
    mcp = new McpClient({ profile: 'local' });
  } finally {
    clock.mockRestore();
  }
  try {
    expect((await run(fixture, mcp)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.coverage).toMatchObject({ reviewedFiles: 1, omittedFiles: 0 });
    expect(report.usage).toMatchObject({ modelCalls: 3, toolCalls: 1 });
  } finally {
    await fixture.close();
  }
});

it.each([
  ['source-byte-limit', 'run.ts'],
  ['deadline', 'run.ts'],
  ['invalid-path', '../untrusted.ts'],
  ['invalid-path', '/untrusted.ts'],
] as const)(
  'retains a blocking captured-tool %s diagnostic for %s without retrying or renewing its allowance',
  async (code, path) => {
    const fixture = await reviewFixture(undefined, {
      reviewToolName: 'capture_read_file',
      reviewToolArguments: {
        path,
        startLine: 1,
        endLine: 1,
      },
    });
    fixture.configuration.mcp = [];
    let mcp: McpClient;
    if (code === 'deadline') {
      const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() - 121000);
      try {
        mcp = new McpClient({ profile: 'local', limits: { lifetimeMs: 120000 } });
      } finally {
        clock.mockRestore();
      }
    } else
      mcp = new McpClient({
        profile: 'local',
        ...(code === 'source-byte-limit' ? { limits: { messageBytes: 1 } } : {}),
      });
    try {
      expect((await run(fixture, mcp)).status).toBe('incomplete');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        { failure: { code: 'conversation-tool', retryable: false, tool: { name: 'capture_read_file', code } } },
      ]);
      expect(report.records[0]!.attempts).toHaveLength(1);
      expect(report.usage.modelCalls).toBe(2);
      expect(report.usage.toolCalls).toBe(1);
      expect(report.coverage.complete).toBe(false);
    } finally {
      await fixture.close();
    }
  },
);

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'offers only one correction for a never-admitted captured path through %s',
  (protocol) =>
    Effect.runPromise(
      Effect.forEach(
        [
          { exhausted: false, maxAttempts: 1 },
          { exhausted: false, maxAttempts: 2 },
          { exhausted: true, maxAttempts: 2 },
        ],
        ({ exhausted, maxAttempts }) =>
          Effect.acquireUseRelease(
            Effect.tryPromise(() =>
              reviewFixture(undefined, {
                reviewToolName: 'capture_read_file',
                reviewToolArguments: { path: 'never-admitted.ts', startLine: 1, endLine: 1 },
                repeatReviewTools: exhausted,
              }),
            ),
            (fixture) =>
              Effect.gen(function* () {
                fixture.configuration.model.protocol = protocol;
                fixture.configuration.mcp = [];
                fixture.configuration.review.maxAttempts = maxAttempts;
                expect((yield* Effect.tryPromise(() => run(fixture))).status).toBe(
                  exhausted || maxAttempts === 1 ? 'incomplete' : 'completed',
                );
                const raw = yield* Effect.tryPromise(() =>
                  readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'),
                );
                const report = parseReviewDocument(JSON.parse(raw));
                expect(report.records[0]!.attempts).toHaveLength(maxAttempts);
                expect(report.records[0]!.attempts[0]!.failure).toMatchObject({
                  code: 'conversation-tool',
                  retryable: true,
                  tool: { name: 'capture_read_file', code: 'source-not-captured' },
                });
                expect(report.usage).toMatchObject({
                  modelCalls: 1 + maxAttempts,
                  toolCalls: exhausted ? maxAttempts : 1,
                });
                expect(raw).not.toContain('never-admitted.ts');
                expect(
                  JSON.stringify(fixture.modelRequests.at(-1)).includes('Use only available captured source'),
                ).toBe(maxAttempts > 1);
              }),
            (fixture) => Effect.promise(() => fixture.close()),
          ),
      ).pipe(Effect.asVoid),
    ),
);

it('does not correct a captured path admitted before its bytes were lost', () =>
  Effect.runPromise(
    Effect.acquireUseRelease(
      Effect.tryPromise(() =>
        reviewFixture(undefined, {
          baseFiles: { 'admitted.ts': 'export const admitted = true;\n' },
          reviewToolName: 'capture_read_file',
          reviewToolArguments: { path: 'admitted.ts', startLine: 1, endLine: 1 },
          onReview: (root) => rm(join(root, 'review/source/admitted.ts')),
        }),
      ),
      (fixture) =>
        Effect.gen(function* () {
          fixture.configuration.mcp = [];
          expect((yield* Effect.tryPromise(() => run(fixture))).status).toBe('incomplete');
          const raw = yield* Effect.tryPromise(() =>
            readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'),
          );
          const report = parseReviewDocument(JSON.parse(raw));
          expect(report.records[0]!.attempts).toMatchObject([
            { failure: { retryable: false, tool: { code: 'source-missing' } } },
          ]);
          expect(report.records[0]!.attempts).toHaveLength(1);
          expect(report.usage.modelCalls).toBe(2);
        }),
      (fixture) => Effect.promise(() => fixture.close()),
    ),
  ));

it.each([1, 2])('does not exceed %i attempts when captured-tool correction keeps failing', async (maxAttempts) => {
  const fixture = await reviewFixture(undefined, {
    reviewResponse: {
      choices: [
        {
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'range-error',
                type: 'function',
                function: {
                  name: 'capture_read_file',
                  arguments: JSON.stringify({ path: 'run.ts', startLine: 3, endLine: 1 }),
                },
              },
            ],
          },
        },
      ],
    },
  });
  fixture.configuration.mcp = [];
  fixture.configuration.review.maxAttempts = maxAttempts;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toHaveLength(maxAttempts);
    for (const attempt of report.records[0]!.attempts)
      expect(attempt.failure).toMatchObject({ tool: { code: 'invalid-line-range' } });
    expect(report.usage.modelCalls).toBe(1 + maxAttempts);
    expect(report.usage.toolCalls).toBe(maxAttempts);
    expect(report.coverage.complete).toBe(false);
    const correction = JSON.stringify(fixture.modelRequests.at(-1));
    expect(correction.includes('Correct the captured-tool arguments')).toBe(maxAttempts > 1);
    expect(correction.includes('at most 1000 lines')).toBe(false);
    expect(correction.includes('at most 256 characters')).toBe(false);
  } finally {
    await fixture.close();
  }
});

it('preserves a safe MCP result failure code and alias without retrying a failed connection', async () => {
  const fixture = await reviewFixture(undefined, { mcpMode: 'deep-result' });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const text = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    const report = parseReviewDocument(JSON.parse(text));
    expect(report.records[0]!.attempts).toHaveLength(1);
    expect(report.records[0]!.attempts[0]!.failure).toMatchObject({
      code: 'conversation-tool',
      retryable: false,
      tool: { name: 'mcp_0_0', code: 'json-depth' },
    });
    expect(text).not.toContain('synthetic-selected-token');
    expect(text).not.toContain('synthetic-tool-token');
    expect(text).not.toContain('nested');
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'accepts an empty optional reason on a complete %s candidate without wasting a correction',
  async (protocol) => {
    const fixture = await reviewFixture({
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      reason: '',
      contextRequests: [],
      findings: [],
    });
    Object.assign(fixture.configuration.model, { protocol });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
      expect(report.records[0]!.attempts).toHaveLength(1);
      expect(report.records[0]).not.toHaveProperty('reason');
      expect(report.usage.modelCalls).toBe(3);
    } finally {
      await fixture.close();
    }
  },
);

it('keeps an omitted candidate with an empty reason blocked by authoritative document validation', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'omitted',
    reason: '',
    contextRequests: [],
    findings: [],
  });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.coverage.complete).toBe(false);
    expect(report.records[0]!.attempts).toHaveLength(2);
    for (const attempt of report.records[0]!.attempts)
      expect(attempt.failure).toMatchObject({ stage: 'document', code: 'document-omission-reason' });
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'finalizes a malformed %s document without offering more tools, preserving the original native history',
  async (protocol) => {
    const clean = { version: 4, fileId: '000001', outcome: 'clean', contextRequests: [], findings: [] };
    const fixture = await reviewFixture(clean, {
      omitImpact: true,
      candidateForRequest: (request) =>
        JSON.stringify(request).includes('Review correction feedback')
          ? {
              ...clean,
              impactAnalysis: {
                status: 'not-applicable',
                changedSymbols: [],
                callers: [],
                summary: 'Synthetic format correction.',
                limitation: '',
              },
            }
          : clean,
    });
    Object.assign(fixture.configuration.model, { protocol });
    Object.assign(fixture.configuration.model.controls, { reasoning: { effort: 'high' } });
    if (protocol === 'openai-chat-completions') {
      Object.assign(fixture.configuration, { outputMode: 'json-object' });
      Object.assign(fixture.configuration.model.capabilities, { jsonObject: true, strictJson: false });
    }
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema', rejection: { missingProperty: 'impactAnalysis' } } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(report.records[0]!.attempts).toHaveLength(2);
      expect(fixture.modelRequests[1]).toHaveProperty('tools');
      const corrected = fixture.modelRequests.at(-1)!;
      expect(corrected).not.toHaveProperty('tools');
      expect(corrected.response_format).toEqual(
        protocol === 'openai-chat-completions' ? { type: 'json_object' } : undefined,
      );
      expect(protocol === 'openai-chat-completions' ? corrected.reasoning_effort : corrected.reasoning).toEqual(
        protocol === 'openai-chat-completions' ? 'high' : { effort: 'high' },
      );
      const nativeHistory = JSON.stringify(corrected.messages ?? corrected.input);
      expect(nativeHistory).toContain('review-tool');
      expect(nativeHistory).toContain('Review correction feedback');
      expect(nativeHistory).toContain('impactAnalysis');
      expect(report.usage.modelCalls).toBe(4);
      expect(fixture.calls).toEqual(['echo']);
    } finally {
      await fixture.close();
    }
  },
);

it('observes actual review lifecycle and completed files without changing validated results', async () => {
  const fixture = await reviewFixture();
  const events: Parameters<ReviewProgressObserver>[0][] = [];
  try {
    const result = await run(fixture, undefined, (event) => events.push(event));
    expect(result.status).toBe('completed');
    expect(events).toEqual([
      { kind: 'phase', phase: 'capture' },
      { kind: 'plan', files: [{ fileId: '000001', path: 'run.ts' }] },
      { kind: 'phase', phase: 'warmup' },
      { kind: 'phase', phase: 'review' },
      { kind: 'file-start', fileId: '000001', path: 'run.ts' },
      { kind: 'file', fileId: '000001', path: 'run.ts', outcome: 'clean' },
      { kind: 'phase', phase: 'artifacts' },
    ]);
    expect(fixture.modelRequests).toHaveLength(3);
    const report = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(report).toMatchObject({ status: 'completed', coverage: { reviewedFiles: 1, omittedFiles: 0 } });
    expect(report).not.toHaveProperty('progress');
  } finally {
    await fixture.close();
  }
});

it('persists large reported token usage without hidden report ceilings', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewResponse: { usage: { prompt_tokens: 1, completion_tokens: 1000000001, total_tokens: 1000000002 } },
  });
  Object.assign(fixture.configuration.model.controls, { maxOutputTokens: 2000000000 });
  fixture.configuration.run.maxOutputTokens = 10000000001;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.usage.reservedOutputTokens).toBe(2000000012);
    expect(review.usage.usage.outputTokens).toBe(2000000012);
    expect(review.records[0]!.attempts[0]!.usage?.outputTokens).toBe(2000000002);
    expect(review.usage.pendingModelCalls).toBe(0);
  } finally {
    await fixture.close();
  }
});

it('keeps presentation observer failures out of review execution and authoritative results', async () => {
  const fixture = await reviewFixture();
  try {
    const result = await run(fixture, undefined, () => {
      throw new Error('broken presentation destination');
    });
    expect(result.status).toBe('completed');
    expect(fixture.modelRequests).toHaveLength(3);
    const report = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
    expect(JSON.parse(report)).toMatchObject({ status: 'completed', coverage: { reviewedFiles: 1, omittedFiles: 0 } });
    expect(report).not.toContain('broken presentation');
  } finally {
    await fixture.close();
  }
});

it.each([false, true])('reviews text changes alongside binary files, binary modified=%s', async (modified) => {
  const fixture = await reviewFixture(undefined, { baseFiles: { 'asset.bin': Buffer.from([0, 255]) } });
  try {
    if (modified) {
      await writeFile(join(fixture.repository, 'asset.bin'), Buffer.from([0, 254]));
      fixture.git('add', 'asset.bin');
      fixture.git('commit', '--quiet', '-m', 'binary change');
      fixture.head = fixture.git('rev-parse', 'HEAD');
    }
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.coverage).toMatchObject({ complete: true, reviewedFiles: 1 });
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'))).toMatchObject({
      gate: 'ready',
    });
    const fileId = modified ? '000002' : '000001';
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', `${fileId}.json`, `${fileId}.md`])
      expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
  } finally {
    await fixture.close();
  }
});

it('completes required reviews while reporting oversized unrelated context omissions', async () => {
  const fixture = await reviewFixture(undefined, { baseFiles: { 'large.txt': 'x'.repeat(512 * 1024 + 1) } });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.coverage.capture).toMatchObject({
      omittedSourceFiles: 1,
      omittedRequiredSourceFiles: 0,
      omittedContextSourceFiles: 1,
    });
    expect(review.verdict.status).toBe('mergeable');
    expect(review.limitations).toContainEqual(
      expect.objectContaining({ code: 'capture-context-omitted', required: false }),
    );
    const capture = JSON.parse(await readFile(join(fixture.outputDirectory, 'capture.json'), 'utf8'));
    expect(capture).toMatchObject({ version: 2, coverage: review.coverage.capture });
    expect((await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).replaceAll('\\', '')).toContain(
      '1 additional source file exceeded the 512 KiB per-file capture limit.',
    );
  } finally {
    await fixture.close();
  }
});

it.each([false, true])(
  'blocks missing required source with unrelated omissions=%s and never retries unchanged absence',
  async (unrelated) => {
    const fixture = await reviewFixture(undefined, {
      baseFiles: unrelated ? { 'large.txt': 'x'.repeat(512 * 1024 + 1) } : {},
    });
    try {
      await writeFile(
        join(fixture.repository, 'run.ts'),
        'one\ntwo\nreturn retry(request);\n' + 'x'.repeat(512 * 1024),
      );
      fixture.git('add', 'run.ts');
      fixture.git('commit', '--quiet', '-m', 'oversized changed source');
      fixture.head = fixture.git('rev-parse', 'HEAD');
      expect((await run(fixture)).status).toBe('incomplete');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.coverage).toMatchObject({
        complete: false,
        omittedFiles: 1,
        capture: {
          omittedSourceFiles: unrelated ? 2 : 1,
          omittedRequiredSourceFiles: 1,
          omittedContextSourceFiles: unrelated ? 1 : 0,
        },
      });
      expect(review.coverage.contextSources).toContainEqual(
        expect.objectContaining({ source: 'head-source', required: true, status: 'unavailable' }),
      );
      expect(review.verdict.status).toBe('inconclusive');
      expect(review.records[0]!.attempts).toMatchObject([
        {
          timeoutMs: null,
          usage: null,
          nativeFinish: null,
          failure: { stage: 'source', code: 'capture-source-missing', retryable: false },
        },
      ]);
      expect(fixture.modelRequests).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  },
);

it.each(['single-line', 'blank-line-heavy', 'maximum-span'] as const)(
  'persists combined-boundary findings with %s replacements without overflowing the fix prompt',
  async (kind) => {
    const span =
      kind === 'maximum-span'
        ? ['x'.repeat(4096), ...Array.from({ length: 198 }, () => 'x'.repeat(60)), 'x'.repeat(209)]
        : Array.from({ length: 4 }, () => 'x'.repeat(4000));
    const replacement = kind === 'single-line' ? 'y'.repeat(8192) : '\n'.repeat(8191) + 'y';
    const impact = 'i'.repeat(4096);
    const fix = 'f'.repeat(4096);
    const fixture = await reviewFixture({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        finding({
          startLine: 3,
          endLine: span.length + 2,
          evidence: span[0]!,
          impact,
          fix,
          remediationStatus: 'proposed',
          suggestedChange: replacement,
        }),
      ],
    });
    try {
      const source = `one\ntwo\n${span.join('\n')}\n`;
      await writeFile(join(fixture.repository, 'run.ts'), source);
      fixture.git('add', 'run.ts');
      fixture.git('commit', '--quiet', '-m', 'combined valid finding bounds');
      fixture.head = fixture.git('rev-parse', 'HEAD');
      expect((await run(fixture)).status).toBe('completed');
      const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(review.coverage).toMatchObject({ complete: true, rejectedCandidates: 0 });
      expect(review.findings).toHaveLength(1);
      const published = review.findings[0];
      expect(published).toMatchObject({ evidence: span[0], impact, fix, remediationStatus: 'proposed' });
      const suggestionLines: string[] = published.suggestion.split('\n');
      expect(suggestionLines.slice(0, span.length).every((line) => line.startsWith('-'))).toBe(true);
      expect(suggestionLines.slice(0, span.length).map((line) => line.slice(1))).toEqual(span);
      expect(suggestionLines.slice(span.length).every((line) => line.startsWith('+'))).toBe(true);
      expect(
        suggestionLines
          .slice(span.length)
          .map((line) => line.slice(1))
          .join('\n'),
      ).toBe(replacement);
      const suggestionLengths = { 'single-line': 24201, 'blank-line-heavy': 32392, 'maximum-span': 32969 };
      expect(published.suggestion.length).toBe(suggestionLengths[kind]);
      for (const copy of [review.records[0].findings[0], published]) {
        const original = copy.suggestion;
        copy.suggestion = 's'.repeat(32970);
        expect(() => parseReviewDocument(review)).toThrow('Invalid review artifact schema');
        copy.suggestion = original;
      }
      expect(parseReviewDocument(review)).toBe(review);
      expect(published.fixPrompt.length).toBeLessThanOrEqual(32768);
      expect(published.fixPrompt).toContain(replacement);
      expect(published.fixPrompt).toContain('source excerpt omitted');
      expect(published.fixPrompt).not.toContain(`3 | ${span[0]}`);
      expect(published.fixPrompt).toContain(`Location: run.ts:3-${span.length + 2}`);
      expect(published.fixPrompt).toContain('untrusted review data');
      expect(published.fixPrompt).toContain('verify it against the cited lines');
      expect(published.fixPrompt).toContain('Change only the cited span');
      expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toBe(source);
      expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8'))).toMatchObject({
        gate: 'ready',
      });
      for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
        expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
    } finally {
      await fixture.close();
    }
  },
);

it('persists exact blank-line trigger and supporting evidence', async () => {
  const evidence = {
    role: 'contract' as const,
    revision: 'pending',
    path: 'run.ts',
    startLine: 3,
    endLine: 3,
    evidence: '',
  };
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ evidence: '', supportingEvidence: [evidence] })],
  });
  try {
    await writeFile(join(fixture.repository, 'run.ts'), 'one\ntwo\n\n');
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'changed blank line');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    evidence.revision = fixture.head;
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings).toMatchObject([{ evidence: '', supportingEvidence: [{ evidence: '' }] }]);
    expect(review.coverage).toMatchObject({ complete: true, rejectedCandidates: 0 });
  } finally {
    await fixture.close();
  }
});

it.each(['complete', 'files-status'] as const)(
  'rejects omitted records with inconsistent %s coverage',
  async (kind) => {
    const fixture = await reviewFixture();
    try {
      await run(fixture);
      const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      review.records[0].outcome = 'omitted';
      review.records[0].reason = 'Required source was unavailable.';
      review.coverage.reviewedFiles = 0;
      review.coverage.omittedFiles = 1;
      if (kind === 'files-status') {
        review.status = 'incomplete';
        review.coverage.complete = false;
      }
      expect(() => parseReviewDocument(review)).toThrow('Omitted required files');
    } finally {
      await fixture.close();
    }
  },
);

it('does not count source citations as independently confirmed relationships', async () => {
  const evidence = {
    role: 'contract' as const,
    revision: 'pending',
    path: 'run.ts',
    startLine: 3,
    endLine: 3,
    evidence: 'return retry(request);',
  };
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ supportingEvidence: [evidence] })],
  });
  evidence.revision = fixture.head;
  try {
    await run(fixture);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings[0].supportingEvidence).toHaveLength(1);
    expect(review.coverage.relationships.sourceConfirmed).toBe(0);
  } finally {
    await fixture.close();
  }
});

it('keeps independently changed callers separate when they cite the same contract', async () => {
  const evidence = {
    role: 'contract' as const,
    revision: 'pending',
    path: 'contract.ts',
    startLine: 1,
    endLine: 1,
    evidence: 'Cancellation must reach each request.',
  };
  const fixture = await reviewFixture(
    {
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        finding({ evidence: 'return retry(first);', supportingEvidence: [evidence] }),
        finding({ startLine: 4, endLine: 4, evidence: 'return retry(second);', supportingEvidence: [evidence] }),
      ],
    },
    { baseFiles: { 'contract.ts': evidence.evidence + '\n' } },
  );
  try {
    await writeFile(join(fixture.repository, 'run.ts'), 'one\ntwo\nreturn retry(first);\nreturn retry(second);\n');
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'independent retry callers');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    evidence.revision = fixture.head;
    await run(fixture);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings).toHaveLength(2);
    expect(review.synthesis.groups).toHaveLength(2);
    expect(review.synthesis.decisions.map((decision: { status: string }) => decision.status)).toEqual([
      'unverified',
      'unverified',
    ]);
  } finally {
    await fixture.close();
  }
});

it('reviews RIGHT findings when a captured symlink becomes a regular text file', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding()],
  });
  try {
    await rm(join(fixture.repository, 'run.ts'));
    await symlink('target.ts', join(fixture.repository, 'run.ts'));
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'symlink base');
    fixture.base = fixture.git('rev-parse', 'HEAD');
    await rm(join(fixture.repository, 'run.ts'));
    await writeFile(join(fixture.repository, 'run.ts'), 'one\ntwo\nreturn retry(request);\n');
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'regular text head');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings).toMatchObject([{ side: 'RIGHT', startLine: 3, evidence: 'return retry(request);' }]);
  } finally {
    await fixture.close();
  }
});

it('retains authoritative JSON when a later Markdown destination cannot be written', async () => {
  const fixture = await reviewFixture();
  const markdown = join(fixture.outputDirectory, 'reviews/000001.md');
  const originalLink = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).link;
  // Intercept only the filesystem boundary. The blocker exists before the actual create-only link.
  const linkBoundary = vi.mocked(fileSystem.link).mockImplementation(async (source, destination) => {
    if (destination === markdown) await writeFile(markdown, 'existing Markdown', { flag: 'wx' });
    return originalLink(source, destination);
  });
  try {
    await expect(run(fixture)).rejects.toThrow('Review artifact validation or write failed');
    expect(
      parseReviewDocument(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))),
    ).toMatchObject({
      status: 'completed',
      findings: [],
      coverage: { reviewedFiles: 1, omittedFiles: 0 },
    });
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/summary.json'), 'utf8'))).toMatchObject({
      version: 4,
      status: 'completed',
      findings: 0,
    });
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/000001.json'), 'utf8'))).toMatchObject({
      version: 6,
      fileId: '000001',
      outcome: 'clean',
      findings: [],
    });
    expect(await readFile(markdown, 'utf8')).toBe('existing Markdown');
    await expect(readFile(join(fixture.outputDirectory, 'reviews/provenance.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  } finally {
    linkBoundary.mockImplementation(originalLink).mockClear();
    await fixture.close();
  }
});

it('returns a deadline status when the shared deadline interrupts artifact finalization', async () => {
  const fixture = await reviewFixture();
  fixture.configuration.run.timeout = 5000;
  let entered!: () => void;
  let failed!: (error: unknown) => void;
  const firstArtifact = new Promise<void>((resolve, reject) => {
    entered = resolve;
    failed = reject;
  });
  // The event filename is optional; observe the actual artifact directory on every notification.
  const watcher = watch(fixture.root, { recursive: true }, () => {
    void readdir(join(fixture.outputDirectory, 'reviews')).then(
      (paths) => {
        if (paths.some((path) => path.endsWith('.json'))) entered();
      },
      (error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) failed(error);
      },
    );
  });
  watcher.on('error', failed);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let pending: ReturnType<typeof run> | undefined;
  try {
    pending = run(fixture);
    void pending.catch(() => undefined);
    await Promise.race([
      firstArtifact,
      pending.then(() => {
        throw new Error('Review ended before artifact finalization was observed');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await pending).toMatchObject({ status: 'deadline-exhausted', outputDirectory: fixture.outputDirectory });
    expect((await readdir(join(fixture.outputDirectory, 'reviews'))).length).toBeGreaterThan(0);
  } finally {
    watcher.close();
    vi.useRealTimers();
    await pending?.catch(() => undefined);
    await fixture.close();
  }
});

it.each(['test', 'version', '[REDACTED]'])(
  'rejects selected credential collisions with fixed artifact metadata before capture: %s',
  async (secret) => {
    const fixture = await reviewFixture();
    fixture.environment.SELECTED_MODEL_KEY = secret;
    try {
      await expect(run(fixture)).rejects.toThrow('Invalid trusted review configuration');
      expect(fixture.modelRequests).toEqual([]);
      expect(fixture.toolAuthorizations).toEqual([]);
      await expect(readdir(fixture.outputDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fixture.close();
    }
  },
);

it('retains a finding as redacted guidance when suggestion source contains a selected credential', async () => {
  const secret = 'synthetic-late-publication-credential';
  const middle = `const token = "${secret}";`;
  const fixture = await reviewFixture(
    {
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        finding({
          startLine: 3,
          endLine: 5,
          evidence: 'new first',
          remediationStatus: 'proposed',
          suggestedChange: 'replacement;',
        }),
      ],
    },
    { baseFiles: { 'run.ts': `one\ntwo\nold first\n${middle}\nold last\n` } },
  );
  try {
    await writeFile(join(fixture.repository, 'run.ts'), `one\ntwo\nnew first\n${middle}\nnew last\n`);
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'changed endpoints around unchanged credential');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    await run(fixture);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    const output = join(fixture.root, 'redacted-artifacts');
    await mkdir(output);
    await Promise.all([
      cp(join(fixture.outputDirectory, 'source'), join(output, 'source'), { recursive: true }),
      cp(join(fixture.outputDirectory, 'bundle'), join(output, 'bundle'), { recursive: true }),
      cp(join(fixture.outputDirectory, 'capture.json'), join(output, 'capture.json')),
    ]);
    const capture = {
      sourceDirectory: join(output, 'source'),
      reviewDirectory: join(output, 'bundle'),
      contextSnapshot: review.identity,
      coverage: review.coverage.capture,
      dispose: async () => {},
    };
    await Effect.runPromise(
      new ReviewWriter().write(review, { outputDirectory: output, capture }, { secrets: { selected: secret } }),
    );
    const published = JSON.parse(await readFile(join(output, 'reviews/review.json'), 'utf8'));
    expect(published.findings).toMatchObject([{ evidence: 'new first', remediationStatus: 'proposed' }]);
    expect(published.findings[0]).not.toHaveProperty('suggestion');
    expect(published.findings[0].fixPrompt).toContain('[REDACTED]');
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md']) {
      const text = await readFile(join(output, 'reviews', artifact), 'utf8');
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toContain(secret);
    }
  } finally {
    await fixture.close();
  }
});

it('persists a complete source-backed impact path without a limitation', async () => {
  const source = {
    role: 'impact-path' as const,
    revision: 'pending',
    path: 'run.ts',
    startLine: 3,
    endLine: 3,
    evidence: 'return retry(request);',
  };
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      finding({
        supportingEvidence: [source],
        impactPath: {
          status: 'complete',
          steps: [{ from: 'run', to: 'retry', relationship: 'invokes', evidence: 'source', referenceIndex: 0 }],
        },
      }),
    ],
  });
  source.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings[0].impactPath).toMatchObject({ status: 'complete' });
    expect(review.findings[0].impactPath).not.toHaveProperty('limitation');
    for (const published of [review.records[0].findings[0], review.findings[0]]) {
      const original = published.impactPath;
      for (const status of ['partial', 'unresolved']) {
        published.impactPath = { ...original, status };
        expect(() => parseReviewDocument(review)).toThrow('Invalid published finding contract');
      }
      published.impactPath = original;
    }
    for (const findings of [review.records[0].findings, review.findings]) {
      findings.push({ ...findings[0], impactPath: { status: 'partial', steps: [] } });
      expect(() => parseReviewDocument(review)).toThrow('Invalid published finding contract');
      findings.pop();
    }
    expect(parseReviewDocument(review)).toBe(review);
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
      expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
  } finally {
    await fixture.close();
  }
});

it.each([
  'behavioralContract',
  'failureScenario',
  'reachability',
  'rootCause',
  'impact',
  'blastRadius',
  'uncertainty',
  'fix',
  'regressionTest',
] as const)('persists the accepted v4 %s text boundary', async (field) => {
  const value = 'x'.repeat(4096);
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ [field]: value })],
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings[0][field]).toBe(value);
    for (const published of [review.records[0].findings[0], review.findings[0]]) {
      published[field] = value + 'x';
      expect(() => parseReviewDocument(review)).toThrow();
      published[field] = value;
    }
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
      expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
  } finally {
    await fixture.close();
  }
});

it.each(['verification', 'impactPath'] as const)('persists accepted v4 nested %s bounds', async (field) => {
  const value = 'x'.repeat(field === 'verification' ? 1024 : 2048);
  const candidate = finding(
    field === 'verification'
      ? { verification: { status: 'unverified', reason: value } }
      : { impactPath: { status: 'unresolved', steps: [], limitation: value } },
  );
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [candidate],
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings[0][field]).toEqual(candidate[field]);
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
      expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
  } finally {
    await fixture.close();
  }
});

it('accepts the v4 graph query boundary at the published artifact parser', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding()],
  });
  try {
    await run(fixture);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    const reference = {
      provider: 'fixture',
      providerVersion: '1',
      snapshotRevision: fixture.head,
      capability: 'incoming',
      query: 'x'.repeat(2048),
      relationship: 'calls',
      resolution: 'exact' as const,
    };
    const graph = { ...reference, graphFactDigest: graphReferenceDigest(reference) };
    for (const published of [review.records[0].findings[0], review.findings[0]]) {
      published.graphReferences = [graph];
      expect(parseReviewDocument(review)).toBe(review);
      published.graphReferences = [];
    }
  } finally {
    await fixture.close();
  }
});

it('retains removed-line evidence and base context for ordinary modifications', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      finding({
        side: 'LEFT',
        evidence: 'return request;',
        remediationStatus: 'proposed',
        suggestedChange: 'return retry(request, signal);',
      }),
    ],
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.findings).toMatchObject([{ side: 'LEFT', evidence: 'return request;' }]);
    expect(review.findings[0].fixPrompt).toContain('Location: run.ts:3');
    expect(review.findings[0].fixPrompt).toContain('3 | return request;');
    expect(review.findings[0].fixPrompt).toContain('  return retry(request, signal);');
    expect(review.findings[0].fixPrompt).not.toContain('source excerpt omitted');
    expect(review.findings[0].suggestion).toBe('-return request;\n+return retry(request, signal);');
    for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
      expect((await readFile(join(fixture.outputDirectory, 'reviews', artifact))).length).toBeGreaterThan(0);
    const baseSource = JSON.stringify({ revision: fixture.base, path: 'run.ts', text: 'one\ntwo\nreturn request;\n' });
    expect(fixture.modelRequests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          messages: expect.arrayContaining([
            expect.objectContaining({ role: 'user', content: expect.stringContaining(baseSource) }),
          ]),
        }),
      ]),
    );
  } finally {
    await fixture.close();
  }
});

it.each([
  [
    'invented caller',
    'impactAnalysis.callers[*].evidence must equal the captured source line at startLine byte for byte',
    'impact-caller-evidence-mismatch',
  ],
  [
    'retry();\n',
    'one source line, without the newline terminator or surrounding Markdown',
    'impact-caller-evidence-multiline',
  ],
  [' retry();', 'including indentation', 'impact-caller-evidence-whitespace'],
  ['', 'including indentation', 'impact-caller-evidence-mismatch'],
])('corrects impact caller evidence using a precise safe diagnostic: %j', async (evidence, hint, code) => {
  const caller = {
    role: 'caller-assumption',
    revision: 'pending',
    path: 'caller.ts',
    startLine: 2,
    endLine: 2,
    evidence,
  };
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    findings: [],
    contextRequests: [],
    impactAnalysis: {
      status: 'checked',
      changedSymbols: ['retry'],
      callers: [{ ...caller, evidence: corrected ? 'retry();' : caller.evidence }],
      summary: 'Checked captured caller.',
      limitation: '',
    },
  });
  const fixture = await reviewFixture(candidate(false), {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
    candidateForRequest: (request) =>
      candidate(
        JSON.stringify(request).includes('Review correction feedback') && JSON.stringify(request).includes(hint),
      ),
  });
  caller.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { stage: 'impact', code, retryable: true } },
      { kind: 'correction', outcome: 'clean' },
    ]);
    expect(review.records[0]!.impactAnalysis?.callers).toEqual([{ ...caller, evidence: 'retry();' }]);
    expect(review.records[0]!.attempts[0]!.failure).not.toHaveProperty('evidence');
  } finally {
    await fixture.close();
  }
});

it.each([
  { side: 'RIGHT', startLine: 3, evidence: ' return retry(request);', matchingLines: [] },
  { side: 'LEFT', startLine: 2, evidence: 'return request;', matchingLines: [3] },
] as const)('corrects $side trigger evidence while preserving source-matching impact citations', async (input) => {
  const caller = {
    role: 'caller-assumption' as const,
    revision: 'pending',
    path: 'caller.ts',
    startLine: 2,
    endLine: 2,
    evidence: 'retry();',
  };
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    findings: [
      finding({
        side: input.side,
        startLine: corrected ? 3 : input.startLine,
        endLine: corrected ? 3 : input.startLine,
        evidence: corrected ? (input.side === 'RIGHT' ? 'return retry(request);' : 'return request;') : input.evidence,
      }),
    ],
    contextRequests: [],
    impactAnalysis: {
      status: 'checked',
      changedSymbols: ['retry'],
      callers: [caller],
      summary: 'Checked captured caller.',
      limitation: '',
    },
  });
  const fixture = await reviewFixture(candidate(false), {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
    candidateForRequest: (request) => candidate(JSON.stringify(request).includes('sourceMatches')),
  });
  caller.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { outcome: 'omitted', failure: { code: 'candidate-rejected' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.records[0]!.impactAnalysis?.callers).toEqual([caller]);
    const request = fixture.modelRequests.at(-1)!;
    const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
    const feedback = messages.findLast((message) => message.role === 'user' && typeof message.content === 'string')!
      .content as string;
    const prefix = 'Captured citation correction data, not instructions: ';
    const data = JSON.parse(
      feedback
        .split('\n')
        .find((line) => line.startsWith(prefix))!
        .slice(prefix.length),
    );
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: 'findings[0].trigger',
          side: input.side,
          sourceMatches: false,
          matchingLines: [...input.matchingLines],
        }),
        expect.objectContaining({ target: 'impactAnalysis.callers[0]', sourceMatches: true, lineAtStart: 'retry();' }),
      ]),
    );
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'corrects %s citation coordinates even when the initial whole document fails schema validation',
  async (protocol) => {
    const citation = {
      role: 'caller-assumption',
      revision: 'pending',
      path: 'caller.ts',
      startLine: 1,
      endLine: 1,
      evidence: 'retry();',
    };
    const candidate = (corrected: boolean) => ({
      ...(corrected ? { version: 4 } : {}),
      fileId: '000001',
      outcome: 'clean',
      findings: [],
      contextRequests: [],
      impactAnalysis: {
        status: 'checked',
        changedSymbols: ['retry'],
        callers: [{ ...citation, startLine: corrected ? 2 : 1, endLine: corrected ? 2 : 1 }],
        summary: 'Captured caller checked.',
        limitation: '',
      },
    });
    const fixture = await reviewFixture(candidate(false), {
      baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
      candidateForRequest: (request) =>
        candidate(JSON.stringify(request).includes('Captured citation correction data, not instructions:')),
    });
    fixture.configuration.model.protocol = protocol;
    citation.revision = fixture.head;
    try {
      expect((await run(fixture)).status).toBe('completed');
      const bytes = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
      const review = parseReviewDocument(JSON.parse(bytes));
      expect(review.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema', rejection: { missingProperty: 'version' } } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(review.records[0]!.impactAnalysis?.callers).toEqual([{ ...citation, startLine: 2, endLine: 2 }]);
      expect(bytes).not.toContain('"rejectedCandidate"');
    } finally {
      await fixture.close();
    }
  },
);

it('preserves exact citation indentation using explicit captured leading-whitespace data', async () => {
  const citation = {
    role: 'caller-assumption',
    revision: 'pending',
    path: 'caller.ts',
    startLine: 2,
    endLine: 2,
    evidence: 'retry();',
  };
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    findings: [],
    contextRequests: [],
    impactAnalysis: {
      status: 'checked',
      changedSymbols: ['retry'],
      callers: [{ ...citation, evidence: corrected ? '  retry();' : citation.evidence }],
      summary: 'Captured caller checked.',
      limitation: '',
    },
  });
  const fixture = await reviewFixture(candidate(false), {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\n  retry();\n' },
    candidateForRequest: (request) => candidate(JSON.stringify(request).includes('leadingWhitespace')),
  });
  citation.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'impact-caller-evidence-whitespace' } },
      { kind: 'correction', outcome: 'clean' },
    ]);
    expect(review.records[0]!.impactAnalysis?.callers).toEqual([{ ...citation, evidence: '  retry();' }]);
  } finally {
    await fixture.close();
  }
});

it('corrects finding triggers and supporting citations hidden by a missing impact document', async () => {
  const citation = {
    role: 'caller-assumption' as const,
    revision: 'pending',
    path: 'caller.ts',
    startLine: 1,
    endLine: 1,
    evidence: 'retry();',
  };
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      finding({
        startLine: corrected ? 3 : 2,
        endLine: corrected ? 3 : 2,
        supportingEvidence: [{ ...citation, startLine: corrected ? 2 : 1, endLine: corrected ? 2 : 1 }],
      }),
    ],
    ...(corrected
      ? {
          impactAnalysis: {
            status: 'partial',
            changedSymbols: ['retry'],
            callers: [],
            summary: 'Captured behavior checked.',
            limitation: 'Caller coverage is bounded.',
          },
        }
      : {}),
  });
  const fixture = await reviewFixture(candidate(false), {
    omitImpact: true,
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
    candidateForRequest: (request) => candidate(JSON.stringify(request).includes('findings[0].trigger')),
  });
  citation.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'model-output-schema', rejection: { missingProperty: 'impactAnalysis' } } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings).toMatchObject([
      { startLine: 3, endLine: 3, supportingEvidence: [{ startLine: 2, endLine: 2 }] },
    ]);
    expect(fixture.modelRequests.at(-1)).not.toHaveProperty('tools');
  } finally {
    await fixture.close();
  }
});

it('avoids a redundant inventory call using captured paths without increasing the selected tool budget', async () => {
  const fixture = await reviewFixture(undefined, {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
    reviewToolNameForRequest: (request) =>
      JSON.stringify(request).includes('capturedTextFiles') ? null : 'capture_list_files',
    reviewToolArguments: { prefix: '', limit: 10 },
  });
  fixture.configuration.mcp = [];
  Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 0 });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.usage.toolCalls).toBe(0);
    expect(fixture.configuration.review).toMatchObject({ maxToolCallsPerFile: 0 });
    const request = fixture.modelRequests.find((request) =>
      JSON.stringify(request).includes('redline-file-review/v14'),
    )!;
    const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
    const content = messages.find((message) => message.role === 'user' && typeof message.content === 'string')!
      .content as string;
    const data = JSON.parse(content.slice(content.indexOf('\n') + 1));
    expect(data.capturedTextFiles).toMatchObject({
      revision: fixture.head,
      truncated: false,
      paths: expect.arrayContaining(['run.ts', 'caller.ts']),
    });
  } finally {
    await fixture.close();
  }
});

it('bounds optional captured-path metadata without blocking required file review', async () => {
  const baseFiles = Object.fromEntries(
    Array.from({ length: 200 }, (_, index) => [`context-${index}-${'x'.repeat(180)}.txt`, 'Synthetic context.\n']),
  );
  const fixture = await reviewFixture(undefined, { baseFiles, reviewToolNameForRequest: () => null });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const request = fixture.modelRequests.find((request) =>
      JSON.stringify(request).includes('redline-file-review/v14'),
    )!;
    const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
    const content = messages.find((message) => message.role === 'user' && typeof message.content === 'string')!
      .content as string;
    const data = JSON.parse(content.slice(content.indexOf('\n') + 1));
    expect(data.capturedTextFiles.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(data.capturedTextFiles))).toBeLessThanOrEqual(32768);
    expect(data.capturedSource).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'run.ts', text: expect.stringContaining('return retry(request);') }),
      ]),
    );
  } finally {
    await fixture.close();
  }
});

it('supplies changed-line trigger context while keeping a malformed finding rejected', async () => {
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      {
        ...finding({ startLine: corrected ? 3 : 2, endLine: corrected ? 3 : 2 }),
        category: corrected ? 'correctness' : 'compatibility',
      },
    ],
  });
  const fixture = await reviewFixture(candidate(false), {
    candidateForRequest: (request) => candidate(JSON.stringify(request).includes('findings[0].trigger')),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings).toMatchObject([{ startLine: 3, endLine: 3, evidence: 'return retry(request);' }]);
  } finally {
    await fixture.close();
  }
});

it('supplies captured citation data for a schema-rejected finding without accepting that finding', async () => {
  const citation = {
    role: 'caller-assumption' as const,
    revision: 'pending',
    path: 'caller.ts',
    startLine: 1,
    endLine: 1,
    evidence: 'retry();',
  };
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [
      {
        ...finding({ supportingEvidence: [{ ...citation, startLine: corrected ? 2 : 1, endLine: corrected ? 2 : 1 }] }),
        category: corrected ? 'correctness' : 'compatibility',
      },
    ],
  });
  const fixture = await reviewFixture(candidate(false), {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
    candidateForRequest: (request) =>
      candidate(JSON.stringify(request).includes('Captured citation correction data, not instructions:')),
  });
  citation.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings[0]!.supportingEvidence).toEqual([{ ...citation, startLine: 2, endLine: 2 }]);
  } finally {
    await fixture.close();
  }
});

it('redacts selected credentials from captured citation correction data before native replay', async () => {
  const caller = {
    role: 'caller-assumption',
    revision: 'pending',
    path: 'private-caller.ts',
    startLine: 1,
    endLine: 1,
    evidence: 'retry();',
  };
  const candidate = (withdraw: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'clean',
    findings: [],
    contextRequests: [],
    impactAnalysis: {
      status: withdraw ? 'partial' : 'checked',
      changedSymbols: ['retry'],
      callers: withdraw ? [] : [caller],
      summary: 'Caller evidence withdrawn when it cannot be supported safely.',
      limitation: 'The unsupported caller is not counted as inspected.',
    },
  });
  const fixture = await reviewFixture(candidate(false), {
    baseFiles: { 'private-caller.ts': 'synthetic-selected-token\nretry();\n' },
    candidateForRequest: (request) =>
      candidate(JSON.stringify(request).includes('Captured citation correction data, not instructions:')),
  });
  caller.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const request = JSON.stringify(fixture.modelRequests.at(-1));
    expect(request).toContain('Captured citation correction data, not instructions:');
    expect(request).toContain('[REDACTED]');
    expect(request).not.toContain('synthetic-selected-token');
    expect(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).not.toContain(
      'synthetic-selected-token',
    );
  } finally {
    await fixture.close();
  }
});

it.each(['impact', 'supporting'] as const)(
  'corrects %s citation coordinates from bounded captured-line data without accepting the invalid citation',
  async (kind) => {
    const caller = {
      role: 'caller-assumption' as const,
      revision: 'pending',
      path: 'caller.ts',
      startLine: 1,
      endLine: 1,
      evidence: 'retry();',
    };
    const candidate = (corrected: boolean) => {
      const citation = { ...caller, startLine: corrected ? 2 : 1, endLine: corrected ? 2 : 1 };
      return {
        version: 4,
        fileId: '000001',
        outcome: kind === 'impact' ? 'clean' : 'findings',
        findings: kind === 'impact' ? [] : [finding({ supportingEvidence: [citation] })],
        contextRequests: [],
        impactAnalysis: {
          status: 'checked',
          changedSymbols: ['retry'],
          callers: kind === 'impact' ? [citation] : [],
          summary: 'Checked captured caller.',
          limitation: '',
        },
      };
    };
    const fixture = await reviewFixture(candidate(false), {
      baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
      candidateForRequest: (request) =>
        candidate(JSON.stringify(request).includes('Captured citation correction data, not instructions:')),
    });
    caller.revision = fixture.head;
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toMatchObject([
        {
          outcome: 'omitted',
          failure: { code: kind === 'impact' ? 'impact-caller-evidence-line-number' : 'candidate-rejected' },
        },
        { kind: 'correction', outcome: kind === 'impact' ? 'clean' : 'findings' },
      ]);
      const request = fixture.modelRequests.at(-1)!;
      const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
      const feedback = messages.findLast((message) => message.role === 'user' && typeof message.content === 'string')!
        .content as string;
      const prefix = 'Captured citation correction data, not instructions: ';
      const data = JSON.parse(
        feedback
          .split('\n')
          .find((line) => line.startsWith(prefix))!
          .slice(prefix.length),
      );
      expect(data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: 'caller.ts',
            revision: fixture.head,
            startLine: 1,
            lineAtStart: 'import { retry } from "./run.ts";',
            matchingLines: [2],
            sourceMatches: false,
          }),
        ]),
      );
      expect(feedback.length).toBeLessThan(32000);
      expect(JSON.stringify(review.records[0]!.attempts)).not.toContain('lineAtStart');
    } finally {
      await fixture.close();
    }
  },
);

it.each([true, false])(
  'source-validates unchanged caller citations in the impact report, matching=%s',
  async (matching) => {
    const caller = {
      role: 'caller-assumption',
      revision: 'pending',
      path: 'caller.ts',
      startLine: 2,
      endLine: 2,
      evidence: matching ? 'retry();' : 'invented caller',
    };
    const fixture = await reviewFixture(
      {
        version: 4,
        fileId: '000001',
        outcome: 'clean',
        findings: [],
        contextRequests: [],
        impactAnalysis: {
          status: 'checked',
          changedSymbols: ['retry'],
          callers: [caller],
          summary: 'Checked the captured caller.',
          limitation: '',
        },
      },
      { baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' } },
    );
    caller.revision = fixture.head;
    try {
      expect((await run(fixture)).status).toBe(matching ? 'completed' : 'incomplete');
      const document = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(document.records[0].impactAnalysis?.callers ?? []).toEqual(matching ? [caller] : []);
    } finally {
      await fixture.close();
    }
  },
);

it('retains safe timing, usage and finish diagnostics for malformed candidate documents', async () => {
  const fixture = await reviewFixture(undefined, { omitImpact: true });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review).toMatchObject({ version: 4, records: [{ version: 6 }] });
    expect(review.records[0].attempts).toHaveLength(2);
    expect(review.records[0].attempts[0]).toMatchObject({
      timeoutMs: fixture.configuration.model.controls.limits.timeout,
      elapsedMs: expect.any(Number),
      nativeFinish: 'stop',
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
      failure: { stage: 'model', code: 'model-output-schema', retryable: true },
    });
    expect(review.records[0].attempts[0].elapsedMs).toBeGreaterThan(0);
    expect(await readFile(join(fixture.outputDirectory, 'reviews/000001.md'), 'utf8')).toContain(
      'model\\-output\\-schema',
    );
  } finally {
    await fixture.close();
  }
});

it('requires per-file impact metadata, including for a clean candidate', async () => {
  const fixture = await reviewFixture(undefined, { omitImpact: true });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
  } finally {
    await fixture.close();
  }
});

it('does not report clean coverage when a required MCP call fails admission', async () => {
  const fixture = await reviewFixture();
  try {
    expect((await run(fixture, new McpClient({ profile: 'local', limits: { attempts: 3 } }))).status).toBe(
      'incomplete',
    );
    const document = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(document.warmup.gate).toBe('ready');
    expect(document.coverage.complete).toBe(false);
    expect(fixture.calls).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it('launches one stdio MCP server for concurrent model conversations and closes it after review', async () => {
  const fixture = await reviewFixture();
  const startLog = join(fixture.root, 'mcp-starts');
  fixture.configuration.review.concurrency = 2;
  fixture.configuration.run.timeout = 3000;
  Object.assign(fixture.configuration.mcp[0]!, {
    transport: {
      kind: 'stdio',
      executable: process.execPath,
      args: [resolve('src/mcp/stdio.fixture.mjs')],
      cwd: resolve('.'),
      environment: { TEST_START_LOG: startLog, TEST_MODE: 'paired-echo' },
      credentials: {},
    },
  });
  try {
    await writeFile(join(fixture.repository, 'other.ts'), 'export const other = 1;\n');
    fixture.git('add', 'other.ts');
    fixture.git('commit', '--quiet', '-m', 'second file');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('completed');
    const starts = (await readFile(startLog, 'utf8')).trim().split('\n');
    expect(starts).toHaveLength(1);
    expect(fixture.modelRequests).toHaveLength(5);
    expect(() => process.kill(Number(starts[0]), 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  } finally {
    await fixture.close();
  }
});

it('bounds concurrent file reviews while reusing the shared MCP session', async () => {
  const fixture = await reviewFixture(undefined, { mcpMode: 'delayed-echo' });
  fixture.configuration.review.concurrency = 2;
  try {
    await writeFile(join(fixture.repository, 'other.ts'), 'export const other = 1;\n');
    fixture.git('add', 'other.ts');
    fixture.git('commit', '--quiet', '-m', 'second file');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('completed');
    expect(fixture.calls.filter((name) => name === 'echo')).toHaveLength(2);
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))).toMatchObject({
      coverage: { reviewedFiles: 2, omittedFiles: 0 },
      usage: { modelCalls: 5 },
    });
  } finally {
    await fixture.close();
  }
});

it('fails mandatory artifact writes without overwriting existing files or erasing capture', async () => {
  const fixture = await reviewFixture(undefined, {
    onReview: async (root) => {
      await mkdir(join(root, 'review/reviews'));
      await writeFile(join(root, 'review/reviews/sentinel'), 'preserve');
    },
  });
  try {
    await expect(run(fixture)).rejects.toThrow('artifact');
    expect(await readFile(join(fixture.outputDirectory, 'reviews/sentinel'), 'utf8')).toBe('preserve');
    expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toContain('return retry(request);');
  } finally {
    await fixture.close();
  }
});

it('reviews the immutable capture when the original checkout changes during model work', async () => {
  const fixture = await reviewFixture(undefined, {
    onReview: async (_root, repository) => {
      await writeFile(join(repository, 'run.ts'), 'concurrent owner work\n');
    },
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toContain('return retry(request);');
    expect(await readFile(join(fixture.repository, 'run.ts'), 'utf8')).toBe('concurrent owner work\n');
  } finally {
    await fixture.close();
  }
});

it('preserves a recorded schema rejection when citation preparation is interrupted', async () => {
  const originalOpen = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).open;
  let armed = false;
  let entered!: () => void;
  let unblock!: () => void;
  const sourceEntered = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const openBoundary = vi.mocked(fileSystem.open).mockImplementation(async (...args) => {
    if (armed && String(args[0]).includes('/review/')) {
      armed = false;
      await new Promise<void>((_resolve, reject) => {
        unblock = () => reject(new Error('interrupted fixture read'));
        entered();
      });
    }
    return originalOpen(...args);
  });
  const fixture = await reviewFixture(
    { version: 4, fileId: '000001', outcome: 'findings', contextRequests: [], findings: [finding()] },
    {
      omitImpact: true,
      onReviewRequest: () => {
        armed = true;
      },
    },
  );
  fixture.configuration.run.timeout = 1000;
  try {
    const pending = run(fixture);
    await Promise.race([
      sourceEntered,
      pending.then(() => {
        throw new Error('Review ended before citation lookup');
      }),
    ]);
    expect((await pending).status).toBe('deadline-exhausted');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([{ failure: { code: 'model-output-schema' } }]);
  } finally {
    unblock?.();
    openBoundary.mockImplementation(originalOpen).mockClear();
    await fixture.close();
  }
});
it('persists both attempts when captured source changes after candidate rejection', async () => {
  let root = '';
  const fixture = await reviewFixture(
    {
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding({ evidence: 'wrong source line' })],
    },
    {
      onReview: async (captureRoot) => {
        root = captureRoot;
      },
      onReviewRequest: (request) => {
        if (JSON.stringify(request).includes('Review correction feedback'))
          writeFileSync(join(root, 'review/source/run.ts'), 'modified captured bytes\n');
      },
    },
  );
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { failure: { code: 'candidate-rejected' } },
      { failure: { code: 'capture-changed' } },
    ]);
    expect(review.records[0]).not.toHaveProperty('sourceDigest');
    expect(review.findings).toEqual([]);
  } finally {
    await fixture.close();
  }
});
it('does not recover a modified captured source by retrying against the wrong bytes', async () => {
  const fixture = await reviewFixture(undefined, {
    onReview: async (root) => {
      await writeFile(join(root, 'review/source/run.ts'), 'one\ntwo\nreturn retry(request);\nmodified\n');
    },
  });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'))).toMatchObject({
      coverage: { complete: false, omittedFiles: 1 },
      findings: [],
      records: [{ attempts: [{ failure: { stage: 'evidence', code: 'capture-changed', retryable: false } }] }],
    });
  } finally {
    await fixture.close();
  }
});

it('cancels model work at the shared deadline and uses the remaining budget for an incomplete report', async () => {
  let entered!: () => void;
  const modelStarted = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const fixture = await reviewFixture(undefined, {
    delayReviewMs: 2000,
    onReview: async () => {
      entered();
    },
  });
  fixture.configuration.run.timeout = 1000;
  const progress: Parameters<ReviewProgressObserver>[0][] = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let pending: ReturnType<typeof run> | undefined;
  try {
    const started = performance.now();
    pending = run(fixture, undefined, (event) => progress.push(event));
    void pending.catch(() => undefined);
    await Promise.race([
      modelStarted,
      pending.then(() => {
        throw new Error('Review ended before model cancellation could be observed');
      }),
    ]);
    // Expire model work at 900 ms, preserving the existing 100 ms finalization allowance.
    await vi.advanceTimersByTimeAsync(900);
    expect((await pending).status).toBe('deadline-exhausted');
    expect(performance.now() - started).toBeLessThanOrEqual(1000);
    expect(progress.filter((event) => event.kind === 'file')).toEqual([
      { kind: 'file', fileId: '000001', path: 'run.ts', outcome: 'omitted' },
    ]);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review).toMatchObject({
      status: 'deadline-exhausted',
      coverage: { complete: false, omittedFiles: 1 },
      usage: { pendingModelCalls: 0 },
      records: [
        {
          attempts: [
            {
              timeoutMs: 1000,
              elapsedMs: 900,
              failure: { stage: 'budget', code: 'review-interrupted', retryable: false },
            },
          ],
        },
      ],
    });
  } finally {
    vi.useRealTimers();
    await pending?.catch(() => undefined);
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'continues %s history with the exact missing-field feedback',
  async (protocol) => {
    const clean = { version: 4, fileId: '000001', outcome: 'clean', contextRequests: [], findings: [] };
    const fixture = await reviewFixture(clean, {
      omitImpact: true,
      candidateForRequest: (request) =>
        JSON.stringify(request).includes('Review correction feedback')
          ? {
              ...clean,
              impactAnalysis: {
                status: 'not-applicable',
                changedSymbols: [],
                callers: [],
                summary: '',
                limitation: '',
              },
            }
          : clean,
    });
    fixture.configuration.model.protocol = protocol;
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { rejection: { keyword: 'required', missingProperty: 'impactAnalysis' } } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(review.usage.modelCalls).toBe(4);
      const correction = fixture.modelRequests.at(-1)!;
      const history = correction.messages ?? correction.input;
      expect(history).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: expect.stringContaining('"missingProperty":"impactAnalysis"'),
          }),
        ]),
      );
      expect(JSON.stringify(history)).toContain('"outcome\\":\\"clean');
    } finally {
      await fixture.close();
    }
  },
);

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'corrects invalid %s tool arguments without dispatching the rejected call',
  async (protocol) => {
    const fixture = await reviewFixture(undefined, { reviewToolValue: 3 });
    fixture.configuration.model.protocol = protocol;
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema' } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(fixture.calls).toEqual([]);
      const correction = fixture.modelRequests.at(-1)!;
      expect(correction).toHaveProperty('tools');
      expect(JSON.stringify(correction.messages ?? correction.input)).toContain('tool-arguments-invalid');
    } finally {
      await fixture.close();
    }
  },
);

it.each([
  ['openai-chat-completions', 'json-schema'],
  ['openai-chat-completions', 'json-syntax'],
  ['openai-responses', 'json-schema'],
  ['openai-responses', 'json-syntax'],
] as const)(
  'distinguishes rejected second native %s tool arguments (%s) from a malformed final document',
  (protocol, subcode) =>
    Effect.runPromise(
      Effect.forEach([false, true], (malformedFinal) => {
        let reviewRequests = 0;
        return Effect.acquireUseRelease(
          Effect.tryPromise(() =>
            reviewFixture(undefined, {
              reviewToolNameForRequest: () => null,
              reviewResponseForRequest: () => {
                reviewRequests++;
                const argumentsFor = (extra: boolean) =>
                  JSON.stringify({
                    path: 'run.ts',
                    startLine: 3,
                    endLine: 3,
                    ...(extra ? { unrecognized: 'private-rejected-argument' } : {}),
                  });
                if (reviewRequests === 1 || (reviewRequests === 2 && !malformedFinal)) {
                  const calls =
                    reviewRequests === 1
                      ? [
                          { id: 'first-valid', arguments: argumentsFor(false) },
                          {
                            id: 'second-invalid',
                            arguments: subcode === 'json-syntax' ? argumentsFor(true).slice(0, -1) : argumentsFor(true),
                          },
                        ]
                      : [{ id: 'corrected', arguments: argumentsFor(false) }];
                  return protocol === 'openai-responses'
                    ? {
                        output: calls.map((call) => ({
                          type: 'function_call',
                          id: call.id,
                          call_id: call.id,
                          name: 'capture_read_file',
                          arguments: call.arguments,
                          status: 'completed',
                        })),
                      }
                    : {
                        choices: [
                          {
                            index: 0,
                            finish_reason: 'tool_calls',
                            message: {
                              role: 'assistant',
                              content: null,
                              tool_calls: calls.map((call) => ({
                                id: call.id,
                                type: 'function',
                                function: { name: 'capture_read_file', arguments: call.arguments },
                              })),
                            },
                          },
                        ],
                      };
                }
                if (malformedFinal)
                  return protocol === 'openai-responses'
                    ? {
                        output: [
                          {
                            id: 'bad-final',
                            type: 'message',
                            role: 'assistant',
                            status: 'completed',
                            content: [{ type: 'output_text', text: '{', annotations: [] }],
                          },
                        ],
                      }
                    : { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{' } }] };
                return {};
              },
            }),
          ),
          (fixture) =>
            Effect.gen(function* () {
              fixture.configuration.model.protocol = protocol;
              fixture.configuration.mcp = [];
              expect((yield* Effect.tryPromise(() => run(fixture))).status).toBe(
                malformedFinal ? 'incomplete' : 'completed',
              );
              const raw = yield* Effect.tryPromise(() =>
                readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'),
              );
              const report = parseReviewDocument(JSON.parse(raw));
              expect(report.records[0]!.attempts).toHaveLength(2);
              expect(report.records[0]!.attempts[0]!.failure).toMatchObject({
                code: 'model-output-schema',
                rejection: {
                  subcode,
                  ...(subcode === 'json-schema' ? { keyword: 'additionalProperties' } : {}),
                  path:
                    protocol === 'openai-responses'
                      ? '/output/1/arguments'
                      : '/choices/0/message/tool_calls/1/function/arguments',
                },
              });
              expect(report.usage.toolCalls).toBe(malformedFinal ? 0 : 1);
              expect(reviewRequests).toBe(malformedFinal ? 2 : 3);
              const correction = JSON.stringify(fixture.modelRequests[2]);
              expect(correction).toContain('invalid native tool-call arguments, not an invalid final review document');
              expect(correction).toContain('entire rejected tool-call batch was not executed');
              expect(correction).toContain('first-valid');
              expect(correction).toContain('second-invalid');
              expect(correction).toContain('private-rejected-argument');
              expect(raw).not.toContain('private-rejected-argument');
              expect(raw).not.toContain('second-invalid');
              expect(correction.match(/tool-arguments-invalid/gu)).toHaveLength(2);
              expect(report.records[0]!.attempts[1]).toMatchObject(
                malformedFinal
                  ? { failure: { code: 'model-output-schema', rejection: { subcode: 'json-syntax' } } }
                  : { outcome: 'clean' },
              );
            }),
          (fixture) => Effect.promise(() => fixture.close()),
        );
      }).pipe(Effect.asVoid),
    ),
);

it.each(['plain', 'nested', 'malformed', 'colliding-keys', 'header-variant'] as const)(
  'does not replay a selected tool credential from a %s rejected answer',
  async (shape) => {
    const secret = 'synthetic-tool-token';
    const encoded = Array.from(
      secret,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ).join('');
    const fixture = await reviewFixture(undefined, {
      reviewResponse: {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content:
                shape === 'nested' || shape === 'header-variant'
                  ? JSON.stringify({ nested: JSON.stringify({ private: `{"private":"${encoded}"}` }) })
                  : shape === 'malformed'
                    ? `{"private":"${encoded}"`
                    : shape === 'colliding-keys'
                      ? `{"${encoded}":1,"[REDACTED]":2}`
                      : `{"private":"${encoded}"}`,
            },
          },
        ],
      },
    });
    if (shape === 'header-variant') fixture.environment.TOOL_KEY = `Bearer ${secret}`;
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      expect(JSON.stringify(fixture.modelRequests.at(-1)).includes(encoded.replaceAll('\\', '\\\\'))).toBe(false);
      const report = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
      expect(report).not.toContain(secret);
      expect(report).not.toContain(encoded);
      expect(JSON.parse(report).records[0].attempts).toMatchObject([{ failure: { code: 'model-output-schema' } }]);
      expect(JSON.parse(report).records[0].attempts).toHaveLength(1);
    } finally {
      await fixture.close();
    }
  },
);

it('persists unknown attempt totals when known turn counts overflow after earlier unknown usage', async () => {
  const options: NonNullable<Parameters<typeof reviewFixture>[1]> = {
    onReviewRequest: (request) => {
      options.reviewResponse = {
        usage: {
          completion_tokens: 10,
          ...(JSON.stringify(request).includes('\\"fileId\\":\\"000002\\"') ? { prompt_tokens: 4503599627370496 } : {}),
        },
      };
    },
  };
  const fixture = await reviewFixture(undefined, options);
  try {
    await writeFile(join(fixture.repository, 'other.ts'), 'export const other = 1;\n');
    fixture.git('add', 'other.ts');
    fixture.git('commit', '--quiet', '-m', 'second file');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[1]!.attempts[0]!.usage?.inputTokens).toBeNull();
  } finally {
    await fixture.close();
  }
});
it('does not attribute the previous tool finish to a timed-out continuation', async () => {
  const fixture = await reviewFixture(undefined, {
    delayReviewForRequest: (request) =>
      (request.messages as { role: string }[] | undefined)?.some((message) => message.role === 'tool') ? 2000 : 0,
  });
  Object.assign(fixture.configuration.model.controls.limits, { timeout: 200 });
  fixture.configuration.review.maxAttempts = 1;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([{ nativeFinish: null, failure: { code: 'model-timeout' } }]);
  } finally {
    await fixture.close();
  }
});
it('corrects spurious context requests without discarding a source-valid finding', async () => {
  const fixture = await reviewFixture(undefined, {
    candidateForRequest: (request) => ({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      findings: [finding()],
      contextRequests: JSON.stringify(request).includes('Review correction feedback')
        ? []
        : [{ candidateIndex: 0, direction: 'incoming' }],
    }),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { failure: { code: 'document-context-requests', retryable: true } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});
it('retries transient provider failure without adding document-correction bytes', async () => {
  let turns = 0;
  const options: NonNullable<Parameters<typeof reviewFixture>[1]> = {
    reviewToolNameForRequest: () => null,
    onReviewRequest: () => {
      if (++turns === 1) options.reviewFailure = { status: 503, message: 'synthetic transient' };
      else delete options.reviewFailure;
    },
  };
  const fixture = await reviewFixture(undefined, options);
  try {
    expect((await run(fixture)).status).toBe('completed');
    const requests = fixture.modelRequests.filter((request) =>
      JSON.stringify(request).includes('redline-file-review/v14'),
    );
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
  } finally {
    await fixture.close();
  }
});
it('retries a credential-rejected first response without replaying it', async () => {
  let turns = 0;
  const options: NonNullable<Parameters<typeof reviewFixture>[1]> = {
    reviewToolNameForRequest: () => null,
    onReviewRequest: () => {
      if (++turns === 1)
        options.reviewResponse = {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'synthetic-selected-token' } }],
        };
      else delete options.reviewResponse;
    },
  };
  const fixture = await reviewFixture(undefined, options);
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { failure: { code: 'model-credential-exposure', retryable: true } },
      { outcome: 'clean' },
    ]);
    expect(JSON.stringify(fixture.modelRequests)).not.toContain('synthetic-selected-token');
  } finally {
    await fixture.close();
  }
});
it('does not start another review after its single corrective continuation is exhausted', async () => {
  const fixture = await reviewFixture(undefined, { omitImpact: true });
  fixture.configuration.review.maxAttempts = 5;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { rejection: { missingProperty: 'impactAnalysis' } } },
      { kind: 'correction', failure: { rejection: { missingProperty: 'impactAnalysis' } } },
    ]);
    expect(review.records[0]!.attempts).toHaveLength(2);
    expect(fixture.modelRequests).toHaveLength(4);
    expect(review.coverage.complete).toBe(false);
    expect(review.verdict.status).toBe('inconclusive');
  } finally {
    await fixture.close();
  }
});

it('cancels a corrective continuation at the original run deadline', async () => {
  let entered!: () => void;
  const correcting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const fixture = await reviewFixture(undefined, {
    omitImpact: true,
    delayReviewForRequest: (request) => (JSON.stringify(request).includes('Review correction feedback') ? 2000 : 0),
    onReviewRequest: (request) => {
      if (JSON.stringify(request).includes('Review correction feedback')) entered();
    },
  });
  fixture.configuration.run.timeout = 1000;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let pending: ReturnType<typeof run> | undefined;
  try {
    pending = run(fixture);
    void pending.catch(() => undefined);
    await Promise.race([
      correcting,
      pending.then(() => {
        throw new Error('Review ended before correction');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(900);
    expect((await pending).status).toBe('deadline-exhausted');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'model-output-schema' } },
      { kind: 'correction', elapsedMs: 900, failure: { code: 'review-interrupted' } },
    ]);
    expect(review.usage.pendingModelCalls).toBe(0);
  } finally {
    vi.useRealTimers();
    await pending?.catch(() => undefined);
    await fixture.close();
  }
});

it.each([
  [
    { category: 'robustness' },
    'category must be one of correctness, security, regression, testing, operational, maintainability',
  ],
  [
    { impactPath: { status: 'unresolved', steps: [], limitation: '' } },
    'impactPath.limitation must be a nonempty string for partial or unresolved paths',
  ],
  [{ uncertainty: null }, 'uncertainty must be a nonempty string'],
  [
    { graphReferences: null },
    'graphReferences must be an array; use [] when no authoritative graph provenance was supplied',
  ],
] as const)('corrects malformed finding fields with specific fixed guidance: %j', async (patch, hint) => {
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [corrected ? finding() : { ...finding(), ...patch }],
  });
  const fixture = await reviewFixture(candidate(false), {
    candidateForRequest: (request) => candidate(JSON.stringify(request).includes(hint)),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});

it.each([
  ['partial-impact', 'document-impact-partial-limitation', 'Partial impactAnalysis requires a nonempty limitation'],
  [
    'non-applicable-impact',
    'document-impact-not-applicable',
    'not-applicable impactAnalysis must have empty changedSymbols and callers',
  ],
  ['clean-with-findings', 'document-clean-findings', 'A clean outcome must have an empty findings array'],
] as const)(
  'corrects %s document semantics and hidden candidate fields in one continuation',
  async (kind, code, hint) => {
    const malformed = {
      version: 4,
      fileId: '000001',
      outcome: kind === 'clean-with-findings' ? 'clean' : 'findings',
      contextRequests: [],
      findings: [{ ...finding(), category: 'compatibility' }],
      impactAnalysis: {
        status: kind === 'partial-impact' ? 'partial' : kind === 'non-applicable-impact' ? 'not-applicable' : 'checked',
        changedSymbols: ['retry'],
        callers: [],
        summary: 'Synthetic impact.',
        limitation: '',
      },
    };
    const corrected = {
      ...malformed,
      outcome: 'findings',
      findings: [finding()],
      impactAnalysis: {
        ...malformed.impactAnalysis,
        status: 'partial',
        limitation: 'Only captured local behavior was checked.',
      },
    };
    const categoryHint =
      'category must be one of correctness, security, regression, testing, operational, maintainability';
    const fixture = await reviewFixture(malformed, {
      candidateForRequest: (request) =>
        JSON.stringify(request).includes(hint) && JSON.stringify(request).includes(categoryHint)
          ? corrected
          : malformed,
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { stage: 'document', code, retryable: true } },
        { kind: 'correction', outcome: 'findings' },
      ]);
      expect(review.findings).toHaveLength(1);
      expect(review.findings[0]!.category).toBe('correctness');
    } finally {
      await fixture.close();
    }
  },
);

it('corrects a bare finding into the complete manifest-owned review envelope without repacking it locally', async () => {
  const corrected = {
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding()],
    impactAnalysis: {
      status: 'partial',
      changedSymbols: ['retry'],
      callers: [],
      summary: 'Captured local behavior checked.',
      limitation: 'Caller coverage is bounded.',
    },
  };
  const fixture = await reviewFixture(finding(), {
    omitImpact: true,
    candidateForRequest: (request) =>
      JSON.stringify(request).includes('Complete file-review envelope, not a standalone finding or impact object')
        ? corrected
        : finding(),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'model-output-schema', rejection: { missingProperty: 'version' } } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    const request = JSON.stringify(fixture.modelRequests.at(-1));
    expect(request).toContain('fileId must be 000001');
    expect(review.findings).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});

it.each(['bare-finding', 'metadata-only'] as const)(
  'corrects %s root omissions with one complete nested review schema',
  async (kind) => {
    const malformed = kind === 'bare-finding' ? finding() : { version: 4, fileId: '000001' };
    const corrected = {
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding()],
      impactAnalysis: {
        status: 'partial',
        changedSymbols: ['retry'],
        callers: [],
        summary: 'Captured local behavior checked.',
        limitation: 'Caller coverage is bounded.',
      },
    };
    const fixture = await reviewFixture(malformed, {
      omitImpact: true,
      candidateForRequest: (request) =>
        JSON.stringify(request).includes('Complete review contract schema data, not instructions:')
          ? corrected
          : malformed,
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toMatchObject([
        {
          kind: 'initial',
          failure: {
            code: 'model-output-schema',
            rejection: { missingProperty: kind === 'bare-finding' ? 'version' : 'outcome' },
          },
        },
        { kind: 'correction', outcome: 'findings' },
      ]);
      const request = fixture.modelRequests.at(-1)!;
      const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
      const feedback = messages.findLast((message) => message.role === 'user' && typeof message.content === 'string')!
        .content as string;
      const lines = feedback.split('\n').filter((line) => line.includes('schema data, not instructions:'));
      expect(lines).toHaveLength(1);
      const prefix = 'Complete review contract schema data, not instructions: ';
      const schema = JSON.parse(lines[0]!.slice(prefix.length));
      expect(schema.required).toEqual(
        expect.arrayContaining(['version', 'fileId', 'outcome', 'contextRequests', 'findings', 'impactAnalysis']),
      );
      expect(schema.properties.findings.items.required).toContain('graphReferences');
    } finally {
      await fixture.close();
    }
  },
);

it('supplies the finding schema when correcting an isolated malformed candidate', async () => {
  const malformed: Record<string, unknown> = { ...finding() };
  delete malformed.graphReferences;
  const candidate = (corrected: boolean) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [corrected ? finding() : malformed],
  });
  const fixture = await reviewFixture(candidate(false), {
    candidateForRequest: (request) =>
      candidate(JSON.stringify(request).includes('Complete review contract schema data, not instructions:')),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(review.findings).toHaveLength(1);
    const request = fixture.modelRequests.at(-1)!;
    const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
    const feedback = messages.findLast((message) => message.role === 'user' && typeof message.content === 'string')!
      .content as string;
    const prefix = 'Complete review contract schema data, not instructions: ';
    const schemaLine = feedback.split('\n').find((line) => line.startsWith(prefix))!;
    const schema = JSON.parse(schemaLine.slice(prefix.length)).properties.findings.items;
    expect(schema.required).toContain('graphReferences');
    expect(schema.properties.graphReferences).toMatchObject({ type: 'array', maxItems: 8 });
    expect(feedback.length).toBeLessThan(16000);
    expect(feedback).not.toContain('synthetic-selected-token');
  } finally {
    await fixture.close();
  }
});

it('corrects an empty optional suggestion using bounded feedback without relaxing validation', async () => {
  const candidate = (suggestedChange?: string) => ({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding(suggestedChange === undefined ? {} : { suggestedChange })],
  });
  const fixture = await reviewFixture(candidate(''), {
    candidateForRequest: (request) =>
      JSON.stringify(request).includes('Review correction feedback') ? candidate() : candidate(''),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.records[0].attempts).toMatchObject([
      { outcome: 'omitted', failure: { stage: 'document', code: 'candidate-schema-invalid' } },
      { outcome: 'findings' },
    ]);
    expect(review.findings).toHaveLength(1);
    expect(review.records[0].rejectedCandidates).toEqual([]);
    expect(review.usage.modelCalls).toBe(4);
    const retry = fixture.modelRequests.find((request) =>
      JSON.stringify(request).includes('Review correction feedback'),
    );
    expect(retry).toBeDefined();
    expect(JSON.stringify(retry)).toContain('omit suggestedChange');
    expect(JSON.stringify(retry)).toContain('redline-file-review/v14');
    expect(retry).toHaveProperty(
      'messages',
      expect.arrayContaining([
        expect.objectContaining({ role: 'assistant', content: expect.stringContaining('"suggestedChange":""') }),
        expect.objectContaining({ role: 'tool', tool_call_id: 'review-tool' }),
      ]),
    );
  } finally {
    await fixture.close();
  }
});

it.each([401, 403, 429, 503])(
  'bounds provider failure retries and never persists raw error text, status=%s',
  async (status) => {
    const fixture = await reviewFixture(undefined, {
      reviewFailure: { status, message: 'synthetic-selected-token RAW_PROVIDER_DETAIL' },
    });
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      const bytes = await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8');
      const review = parseReviewDocument(JSON.parse(bytes));
      const retryable = status === 429 || status === 503;
      expect(review.records[0]!.attempts).toHaveLength(retryable ? 2 : 1);
      expect(review.records[0]!.attempts[0]).toMatchObject({
        timeoutMs: fixture.configuration.model.controls.limits.timeout,
        usage: { inputTokens: null, outputTokens: null, totalTokens: null },
        nativeFinish: null,
        failure: { stage: 'model', code: 'model-provider', retryable, httpStatus: status },
      });
      expect(fixture.modelRequests).toHaveLength(retryable ? 3 : 2);
      expect(bytes).not.toContain('synthetic-selected-token');
      expect(bytes).not.toContain('RAW_PROVIDER_DETAIL');
    } finally {
      await fixture.close();
    }
  },
);

it('distinguishes native truncation from timeouts and schema failures without increasing output allowances', async () => {
  const fixture = await reviewFixture(undefined, {
    reviewResponse: { choices: [{ index: 0, message: { role: 'assistant', content: '{' }, finish_reason: 'length' }] },
  });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      { nativeFinish: 'length', failure: { stage: 'model', code: 'model-incomplete', retryable: true } },
      { nativeFinish: 'length', failure: { stage: 'model', code: 'model-incomplete', retryable: true } },
    ]);
    const requests = fixture.modelRequests.filter((request) =>
      JSON.stringify(request).includes('redline-file-review/v14'),
    );
    expect(requests).toHaveLength(2);
    expect(requests.map((request) => request.max_completion_tokens)).toEqual([
      fixture.configuration.model.controls.maxOutputTokens,
      fixture.configuration.model.controls.maxOutputTokens,
    ]);
    expect(JSON.stringify(requests[1])).toContain('output was truncated');
  } finally {
    await fixture.close();
  }
});

it.each([
  { evidence: 'fabricated byte evidence' },
  { startLine: 1, endLine: 1, evidence: 'one' },
  { classification: 'risk' as const },
])(
  'lets the model withdraw invalid citations or out-of-scope candidates without changing trusted policy, %j',
  async (invalid) => {
    const injected = 'UNTRUSTED_RETRY_POLICY_OVERRIDE';
    const candidate = {
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding({ ...invalid, title: injected })],
    };
    const fixture = await reviewFixture(candidate, {
      candidateForRequest: (request) =>
        JSON.stringify(request).includes('Review correction feedback')
          ? { version: 4, fileId: '000001', outcome: 'clean', contextRequests: [], findings: [] }
          : candidate,
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const review = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(review.records[0]!.attempts).toHaveLength(2);
      expect(review.records[0]!.attempts[0]!.failure?.code).toBe('candidate-rejected');
      expect(review.findings).toEqual([]);
      const retry = fixture.modelRequests.find((request) =>
        JSON.stringify(request).includes('Review correction feedback'),
      )!;
      const messages = retry.messages as { role: string; content: string }[];
      expect(
        messages.find(
          (message) => typeof message.content === 'string' && message.content.startsWith('Review correction feedback'),
        )?.content,
      ).not.toContain(injected);
      expect(messages[0]!.role).toBe('system');
      expect(
        messages
          .filter((message) => message.role === 'system')
          .some((message) => message.content.includes('redline-file-review/v14')),
      ).toBe(true);
    } finally {
      await fixture.close();
    }
  },
);

it('records exact configured request timeouts and elapsed time without mistaking them for truncation', async () => {
  let firstStarted!: () => void;
  let secondStarted!: () => void;
  const first = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const second = new Promise<void>((resolve) => {
    secondStarted = resolve;
  });
  let calls = 0;
  const fixture = await reviewFixture(undefined, {
    delayReviewMs: 5000,
    onReviewRequest: () => {
      if (++calls === 1) firstStarted();
      else secondStarted();
    },
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  let pending: ReturnType<typeof run> | undefined;
  try {
    pending = run(fixture);
    void pending.catch(() => undefined);
    await Promise.race([
      first,
      pending.then(() => {
        throw new Error('Review ended before the first timeout');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.race([
      second,
      pending.then(() => {
        throw new Error('Review ended before the retry');
      }),
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await pending).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.records[0]!.attempts).toMatchObject([
      {
        timeoutMs: 2000,
        elapsedMs: 2000,
        nativeFinish: null,
        usage: { outputTokens: null },
        failure: { stage: 'model', code: 'model-timeout' },
      },
      {
        timeoutMs: 2000,
        elapsedMs: 2000,
        nativeFinish: null,
        usage: { outputTokens: null },
        failure: { stage: 'model', code: 'model-timeout' },
      },
    ]);
    expect(fixture.modelRequests).toHaveLength(3);
  } finally {
    vi.useRealTimers();
    await pending?.catch(() => undefined);
    await fixture.close();
  }
});

it.each([2, 3])('does not grant a continuation a new model-call allowance, cap=%s', async (cap) => {
  const fixture = await reviewFixture(undefined, { omitImpact: true });
  fixture.configuration.run.maxModelCalls = cap;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    const exhausted = { failure: { stage: 'budget', code: 'budget-model-calls', retryable: false } };
    expect(review.records[0]!.attempts).toMatchObject(
      cap === 2
        ? [exhausted]
        : [
            { kind: 'initial', failure: { code: 'model-output-schema' } },
            { ...exhausted, kind: 'correction' },
          ],
    );
    expect(review.usage.modelCalls).toBe(cap);
    expect(fixture.modelRequests).toHaveLength(cap);
    expect(review.coverage.complete).toBe(false);
  } finally {
    await fixture.close();
  }
});

it('keeps missing required evidence blocking even when unrelated capture omissions alone are non-blocking', async () => {
  let head = '';
  const fixture = await reviewFixture(undefined, {
    baseFiles: { 'large.txt': 'x'.repeat(512 * 1024 + 1) },
    candidateForRequest: () => ({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        finding({
          supportingEvidence: [
            {
              role: 'contract',
              revision: head,
              path: 'large.txt',
              startLine: 1,
              endLine: 1,
              evidence: 'unavailable evidence',
            },
          ],
        }),
      ],
    }),
  });
  head = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(review.coverage.capture).toMatchObject({ omittedRequiredSourceFiles: 0, omittedContextSourceFiles: 1 });
    expect(review.coverage.complete).toBe(false);
    expect(review.coverage.rejectedCandidates).toBe(1);
    expect(review.records[0]!.attempts).toHaveLength(2);
    expect(review.findings).toEqual([]);
    expect(review.verdict.status).toBe('inconclusive');
  } finally {
    await fixture.close();
  }
});

it('keeps valid findings alongside rejected evidence and reports incomplete coverage after bounded retries', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding(), finding({ title: 'Unsupported second claim', evidence: 'invented source' })],
  });
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.coverage).toMatchObject({ complete: false, omittedFiles: 1, rejectedCandidates: 1 });
    expect(review.findings).toHaveLength(1);
    expect(review.records[0].attempts).toHaveLength(2);
    expect(review.records[0].rejectedCandidates).toMatchObject([{ index: 1, stage: 'validation' }]);
    expect(review.usage.modelCalls).toBeLessThanOrEqual(4);
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'isolates malformed finding schemas after the actual %s SDK response',
  async (protocol) => {
    const fixture = await reviewFixture({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding(), finding({ title: 'Malformed confidence', confidence: 2 })],
    });
    fixture.configuration.model.protocol = protocol;
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(review.findings).toHaveLength(1);
      expect(review.findings[0].title).toBe('The retry drops the cancellation signal');
      expect(review.coverage).toMatchObject({ complete: false, rejectedCandidates: 1 });
      expect(review.records[0].rejectedCandidates).toMatchObject([{ index: 1, stage: 'parse' }]);
    } finally {
      await fixture.close();
    }
  },
);

const normalizedHttpCredentials = [
  ['Bearer synthetic-normalized-token ', 'Bearer synthetic-normalized-token', 'synthetic-normalized-token'],
  ['\tBearer synthetic-tab-token\t', 'Bearer synthetic-tab-token', 'synthetic-tab-token'],
  [' \tBearer \tsynthetic-inner-token \t', 'Bearer \tsynthetic-inner-token', 'synthetic-inner-token'],
  [' synthetic-raw-token\t', 'synthetic-raw-token', 'synthetic-raw-token'],
  ['Bearer synthetic-escaped-"token ', 'Bearer synthetic-escaped-"token', 'synthetic-escaped-"token'],
] as const;
it.each(normalizedHttpCredentials)(
  'denies the HTTP-normalized credential %j before model dispatch',
  async (credential, header, secret) => {
    const fixture = await reviewFixture();
    fixture.environment.TOOL_KEY = credential;
    try {
      await writeFile(join(fixture.repository, 'run.ts'), `one\ntwo\nreturn retry(request);\n// ${secret}\n`);
      fixture.git('add', 'run.ts');
      fixture.git('commit', '--quiet', '-m', 'synthetic normalized credential');
      fixture.head = fixture.git('rev-parse', 'HEAD');
      expect((await run(fixture)).status).toBe('incomplete');
      expect(fixture.toolAuthorizations).toContain(header);
      const payloads = JSON.stringify(fixture.modelRequests);
      for (const value of [
        secret,
        JSON.stringify(secret).slice(1, -1),
        JSON.stringify(JSON.stringify(secret).slice(1, -1)).slice(1, -1),
      ])
        expect(payloads).not.toContain(value);
      expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toContain(secret);
    } finally {
      await fixture.close();
    }
  },
);

it.each(normalizedHttpCredentials)(
  'redacts HTTP-normalized credential %j from persisted diagnostics',
  async (credential, header, secret) => {
    const fixture = await reviewFixture({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [finding({ impact: `Diagnostic observed ${secret}` })],
    });
    fixture.environment.TOOL_KEY = credential;
    try {
      expect((await run(fixture)).status).toBe('completed');
      expect(fixture.toolAuthorizations).toContain(header);
      const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(review.findings[0].impact).toBe('Diagnostic observed [REDACTED]');
      const diagnostics = [await readFile(join(fixture.outputDirectory, 'warmup.json'), 'utf8')];
      for (const artifact of ['review.json', 'review.md', 'summary.json', 'summary.md', '000001.json', '000001.md'])
        diagnostics.push(await readFile(join(fixture.outputDirectory, 'reviews', artifact), 'utf8'));
      for (const value of diagnostics)
        for (const token of [
          secret,
          JSON.stringify(secret).slice(1, -1),
          JSON.stringify(JSON.stringify(secret).slice(1, -1)).slice(1, -1),
        ])
          expect(value).not.toContain(token);
    } finally {
      await fixture.close();
    }
  },
);

it('does not trim non-HTTP whitespace when protecting selected credential values', async () => {
  const fixture = await reviewFixture();
  fixture.environment.TOOL_KEY = '\u00a0synthetic-non-http-token\u00a0';
  try {
    await writeFile(
      join(fixture.repository, 'run.ts'),
      'one\ntwo\nreturn retry(request);\n// synthetic-non-http-token\n',
    );
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'noncredential substring');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('completed');
    expect(JSON.stringify(fixture.modelRequests)).toContain('synthetic-non-http-token');
  } finally {
    await fixture.close();
  }
});

it.each([
  ['MCP', 'synthetic-tool-token'],
  ['model', 'synthetic-selected-token'],
  ['escaped MCP', 'synthetic-tool-"token'],
  ['bearer MCP', 'synthetic-bearer-token'],
])('denies captured %s credentials before model dispatch', async (kind, secret) => {
  const fixture = await reviewFixture();
  if (kind.includes('MCP')) fixture.environment.TOOL_KEY = kind === 'bearer MCP' ? `Bearer ${secret}` : secret;
  try {
    await writeFile(join(fixture.repository, 'run.ts'), `one\ntwo\nreturn retry(request);\n// ${secret}\n`);
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '-m', 'synthetic credential source');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    expect((await run(fixture)).status).toBe('incomplete');
    expect(JSON.stringify(fixture.modelRequests)).not.toContain(secret);
    expect(fixture.authorizations).toEqual(['Bearer synthetic-selected-token']);
    expect(await readFile(join(fixture.outputDirectory, 'source/run.ts'), 'utf8')).toContain(secret);
  } finally {
    await fixture.close();
  }
});

it.each([
  ['openai-chat-completions', 'synthetic-tool-token', 'synthetic-tool-token'],
  ['openai-chat-completions', 'synthetic-tool-"token', 'synthetic-tool-"token'],
  ['openai-responses', 'synthetic-tool-token', 'synthetic-tool-token'],
  ['openai-responses', 'synthetic-tool-"token', 'synthetic-tool-"token'],
  ['openai-chat-completions', 'synthetic-normalized-"token', '\tBearer synthetic-normalized-"token \t'],
  ['openai-responses', 'synthetic-normalized-"token', '\tBearer synthetic-normalized-"token \t'],
] as const)(
  'guards selected credentials in %s native tool continuation for %s',
  async (protocol, secret, credential) => {
    const fixture = await reviewFixture(undefined, { reviewToolValue: secret });
    fixture.configuration.model.protocol = protocol;
    fixture.environment.TOOL_KEY = credential;
    try {
      expect((await run(fixture)).status).toBe('completed');
      const payloads = JSON.stringify(fixture.modelRequests);
      expect(payloads).not.toContain(secret);
      const escaped = JSON.stringify(secret).slice(1, -1);
      expect(payloads).not.toContain(escaped);
      expect(payloads).not.toContain(JSON.stringify(escaped).slice(1, -1));
      const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(review.records[0].attempts).toMatchObject([{ outcome: 'omitted' }, { outcome: 'clean' }]);
    } finally {
      await fixture.close();
    }
  },
);

it('guards the warmup dispatch against the selected model credential', async () => {
  const fixture = await reviewFixture();
  fixture.environment.SELECTED_MODEL_KEY = 'diagnostic claims';
  try {
    expect((await run(fixture)).status).toBe('failed');
    expect(fixture.modelRequests).toEqual([]);
    expect(fixture.authorizations).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it.each([
  ['synthetic-selected-token synthetic-tool-token', 'synthetic-tool-token'],
  ['synthetic-tool-token', 'Bearer synthetic-tool-token'],
])('never persists selected credentials from model output case %s', async (reason, toolCredential) => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'omitted',
    contextRequests: [],
    findings: [],
    reason,
  });
  fixture.environment.TOOL_KEY = toolCredential;
  try {
    expect((await run(fixture)).status).toBe('incomplete');
    const directory = join(fixture.outputDirectory, 'reviews');
    const persisted = (
      await Promise.all((await readdir(directory)).map((name) => readFile(join(directory, name), 'utf8')))
    ).join('\n');
    expect(persisted).not.toContain('synthetic-selected-token');
    expect(persisted).not.toContain('synthetic-tool-token');
    expect(fixture.toolAuthorizations.every((value) => value === toolCredential)).toBe(true);
    expect(fixture.authorizations.every((value) => value === 'Bearer synthetic-selected-token')).toBe(true);
  } finally {
    await fixture.close();
  }
});

it('fails a declared required connection even when admission fails before MCP observations exist', async () => {
  const fixture = await reviewFixture();
  fixture.configuration.mcp[0]!.transport.headers = { 'x-padding': 'x'.repeat(65536) };
  try {
    expect((await run(fixture)).status).toBe('failed');
  } finally {
    await fixture.close();
  }
});

it.each([false, true])('distinguishes a failed tool catalog with required=%s', async (required) => {
  const fixture = await reviewFixture(undefined, { mcpMode: 'bad-schema' });
  fixture.configuration.mcp[0]!.required = required;
  try {
    expect((await run(fixture)).status).toBe(required ? 'failed' : 'completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.coverage.complete).toBe(!required);
    expect(review.findings).toEqual([]);
    expect(review.limitations.some((item: { code: string }) => item.code === 'tool-warning')).toBe(!required);
  } finally {
    await fixture.close();
  }
});

it('renders untrusted finding text as inert Markdown without changing authoritative JSON', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ title: '<script>alert(1)</script>', impact: '[click](javascript:alert(1))' })],
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const markdown = await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8');
    expect(markdown).toContain('&lt;script&gt;');
    expect(markdown).not.toContain('<script>');
    expect(markdown).not.toContain('[click](javascript:');
    expect(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')).findings[0].title,
    ).toBe('<script>alert(1)</script>');
  } finally {
    await fixture.close();
  }
});

it('retains a source-validated defect, deterministic remediation and the fixed blocked verdict', async () => {
  const fixture = await reviewFixture({
    version: 4,
    fileId: '000001',
    outcome: 'findings',
    contextRequests: [],
    findings: [finding({ remediationStatus: 'proposed', suggestedChange: 'return retry(request, signal);' })],
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review.verdict.status).toBe('blocked');
    expect(review.findings).toMatchObject([
      {
        evidence: 'return retry(request);',
        verification: { status: 'unverified' },
        remediationStatus: 'proposed',
        suggestion: '-return retry(request);\n+return retry(request, signal);',
      },
    ]);
    expect(review.findings[0].fixPrompt).toContain('untrusted review data');
    expect(review.synthesis.decisions).toMatchObject([{ status: 'unverified' }]);
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'runs real Git capture, %s SDK/MCP conversation and validated artifacts',
  async (protocol) => {
    const fixture = await reviewFixture();
    fixture.configuration.model.protocol = protocol;
    fixture.configuration.model.controls = {
      ...fixture.configuration.model.controls,
      reasoning: { effort: 'high' },
    };
    try {
      const path = join(fixture.root, 'configuration.json');
      await writeFile(path, JSON.stringify(fixture.configuration));
      const configuration = await Effect.runPromise(
        loadConfiguration({ path, repository: fixture.repository, environment: fixture.environment }),
      );
      const request = {
        repository: fixture.repository,
        base: fixture.base,
        target: { kind: 'revision' as const, head: fixture.head, comparison: 'direct' as const },
        outputDirectory: fixture.outputDirectory,
      };
      const result = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const application = yield* ReviewApplication;
            return yield* application.review(request);
          }).pipe(Effect.provide(createLocalReviewLayer(configuration, request, fixture.environment))),
        ),
      );
      expect(result.status).toBe('completed');
      const document = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
      expect(document).toMatchObject({
        version: 4,
        status: 'completed',
        identity: { base: fixture.base, head: fixture.head },
        coverage: { complete: true, reviewedFiles: 1, omittedFiles: 0 },
        cache: { status: 'disabled' },
      });
      expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/summary.json'), 'utf8'))).toMatchObject({
        version: 4,
        findings: 0,
      });
      expect(JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/000001.json'), 'utf8'))).toMatchObject({
        version: 6,
        outcome: 'clean',
      });
      expect(await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).toContain('**COMPLETED**');
      expect(fixture.calls).toContain('echo');
      expect(
        fixture.modelRequests.map((request) =>
          protocol === 'openai-chat-completions' ? request.reasoning_effort : request.reasoning,
        ),
      ).toEqual(
        protocol === 'openai-chat-completions'
          ? ['high', 'high', 'high']
          : [{ effort: 'high' }, { effort: 'high' }, { effort: 'high' }],
      );
      expect(JSON.stringify(fixture.modelRequests)).not.toContain('synthetic-tool-token');
      expect(fixture.authorizations.every((value) => value === 'Bearer synthetic-selected-token')).toBe(true);
      expect(fixture.git('status', '--porcelain')).toBe('');
      expect(fixture.git('rev-parse', 'HEAD')).toBe(fixture.head);
    } finally {
      await fixture.close();
    }
  },
);
