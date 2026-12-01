import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
import { expect, it } from 'vitest';
import { CodeContextProvider } from '../code-context/provider.ts';
import { McpClient } from '../mcp/client.ts';
import { ToolDispatcher } from '../mcp/tools.ts';
import { ModelBindings } from '../model-runtime/bindings.ts';
import { ModelConversation } from '../model-runtime/conversation.ts';
import { OpenAiDriver } from '../model-runtime/drivers/openai.ts';
import { OperationalEvents } from '../observability/service.ts';
import { ReviewEngine } from '../review/engine.ts';
import { finding } from '../review/report.fixture.ts';
import { ReviewReuseStore } from '../review/reuse.ts';
import { ReviewWriter } from '../review/writer.ts';
import { GitRevisionSource } from '../revision-source/git.ts';
import { RunBudget } from './budget.ts';
import { createLocalReviewLayer, createReviewLayer } from './composition.ts';
import { loadConfiguration } from './configuration.ts';
import { reviewFixture } from './review.fixture.ts';
import { ReviewApplication } from './review.ts';
import { WarmupService } from './warmup.ts';

async function run(fixture: Awaited<ReturnType<typeof reviewFixture>>, mcp?: McpClient) {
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
  const layer =
    mcp === undefined
      ? createLocalReviewLayer(configuration, request, fixture.environment)
      : createReviewLayer(configuration, {
          source: new GitRevisionSource(request, fixture.environment),
          drivers: [new OpenAiDriver()],
          bindings: new ModelBindings(configuration.selectedCredentials),
          conversation: new ModelConversation(),
          mcp,
          tools: new ToolDispatcher(),
          warmup: new WarmupService(),
          budget: new RunBudget(configuration.run),
          codeContext: new CodeContextProvider(),
          engine: new ReviewEngine(),
          writer: new ReviewWriter(),
          reuse: new ReviewReuseStore(),
          events: new OperationalEvents(),
        });
  return Effect.runPromise(
    Effect.gen(function* () {
      const application = yield* ReviewApplication;
      return yield* application.review(request);
    }).pipe(Effect.provide(layer)),
  );
}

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

it('bounds concurrent file reviews while serializing the shared MCP session', async () => {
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
    });
  } finally {
    await fixture.close();
  }
});

it('cancels model work at the shared deadline and uses the remaining budget for an incomplete report', async () => {
  const fixture = await reviewFixture(undefined, { delayReviewMs: 2000 });
  fixture.configuration.run.timeoutMs = 1000;
  try {
    const started = performance.now();
    expect((await run(fixture)).status).toBe('deadline-exhausted');
    expect(performance.now() - started).toBeLessThan(1600);
    const review = JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8'));
    expect(review).toMatchObject({
      status: 'deadline-exhausted',
      coverage: { complete: false, omittedFiles: 1 },
      usage: { pendingModelCalls: 0 },
    });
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
    fixture.configuration.bindings[0]!.protocol = protocol;
    fixture.configuration.bindings[0]!.controls = {
      ...fixture.configuration.bindings[0]!.controls,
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
        version: 3,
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
        version: 5,
        outcome: 'clean',
      });
      expect(await readFile(join(fixture.outputDirectory, 'reviews/review.md'), 'utf8')).toContain('completed');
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
