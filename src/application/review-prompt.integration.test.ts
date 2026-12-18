import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseReviewDocument } from '../review/document.ts';
import { finding } from '../review/report.fixture.ts';
import { reviewFixture, runReviewFixture as run } from './review.fixture.ts';

it('corrects scalar verification metadata without claiming independent verification', async () => {
  const fixture = await reviewFixture(undefined, {
    candidateForRequest: (request) => ({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        {
          ...finding(),
          verification: JSON.stringify(request).includes('verification must be an object with status unverified')
            ? { status: 'unverified', reason: 'Independent verification has not run.' }
            : 'unverified',
        },
      ],
    }),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(report.findings[0]!.verification).toEqual({
      status: 'unverified',
      reason: 'Independent verification has not run.',
    });
    expect(report.verification).toBe('disabled');
  } finally {
    await fixture.close();
  }
});

it.each([
  'mcp-plan',
  'unoffered-capture',
  'invalid-capture-args',
  'document-with-tool-fields',
  'file-id-only',
  'reason-only',
] as const)('keeps ordinary finalization tool-free for a %s', async (kind) => {
  const plan =
    kind === 'document-with-tool-fields'
      ? {
          version: 4,
          fileId: '000001',
          outcome: 'clean',
          contextRequests: [],
          findings: [],
          name: 'capture_read_file',
          input: { path: 'caller.ts', startLine: 1, endLine: 2 },
        }
      : kind === 'mcp-plan'
        ? { name: 'mcp_0_0', input: { value: 'not executed' } }
        : {
            name: 'capture_read_file',
            ...(kind === 'file-id-only'
              ? { fileId: '000001' }
              : kind === 'reason-only'
                ? { reason: 'Incomplete review envelope' }
                : {}),
            input: { path: 'caller.ts', startLine: kind === 'invalid-capture-args' ? 0 : 1, endLine: 2 },
          };
  const fixture = await reviewFixture(undefined, {
    omitImpact: true,
    baseFiles: { 'caller.ts': 'one\ntwo\n' },
    reviewToolNameForRequest: () => null,
    candidateForRequest: (request) =>
      JSON.stringify(request).includes('Review correction feedback')
        ? {
            version: 4,
            fileId: '000001',
            outcome: 'clean',
            contextRequests: [],
            findings: [],
            impactAnalysis: {
              status: 'partial',
              changedSymbols: ['retry'],
              callers: [],
              summary: 'Inspected supplied source.',
              limitation: 'Caller coverage is bounded.',
            },
          }
        : plan,
  });
  if (kind !== 'mcp-plan') fixture.configuration.mcp = [];
  if (kind === 'unoffered-capture')
    Object.assign(fixture.configuration.model, {
      capabilities: { ...fixture.configuration.model.capabilities, tools: false },
    });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const repair = fixture.modelRequests.find((request) =>
      JSON.stringify(request).includes('Review correction feedback'),
    )!;
    expect(repair).not.toHaveProperty('tools');
    expect(JSON.stringify(repair)).not.toContain('Captured-tool protocol correction');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.usage.toolCalls).toBe(kind === 'mcp-plan' ? 2 : 0);
  } finally {
    await fixture.close();
  }
});

it.each(['attempts', 'tool-calls', 'model-calls'] as const)(
  'does not renew the %s allowance for a serialized captured-tool plan',
  async (limit) => {
    const fixture = await reviewFixture(undefined, {
      omitImpact: true,
      reviewToolNameForRequest: (request) =>
        JSON.stringify(request).includes('Captured-tool protocol correction') ? 'capture_read_file' : null,
      reviewToolArguments: { path: 'run.ts', startLine: 1, endLine: 1 },
      candidateForRequest: () => ({ name: 'capture_read_file', input: { path: 'run.ts', startLine: 1, endLine: 1 } }),
    });
    fixture.configuration.mcp = [];
    if (limit === 'attempts') fixture.configuration.review.maxAttempts = 1;
    else if (limit === 'tool-calls') Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 0 });
    else fixture.configuration.run.maxModelCalls = 2;
    try {
      expect((await run(fixture)).status).toBe('incomplete');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toHaveLength(limit === 'attempts' ? 1 : 2);
      expect(report.records[0]!.attempts.at(-1)?.failure?.code).toBe(
        limit === 'attempts'
          ? 'model-output-schema'
          : limit === 'tool-calls'
            ? 'budget-tool-calls'
            : 'budget-model-calls',
      );
      expect(report.usage.toolCalls).toBe(0);
      expect(report.coverage.complete).toBe(false);
    } finally {
      await fixture.close();
    }
  },
);

it.each([
  ['named-input', 'openai-chat-completions'],
  ['arguments-only', 'openai-chat-completions'],
  ['named-input', 'openai-responses'],
  ['arguments-only', 'openai-responses'],
] as const)(
  'recovers a %s captured-tool plan through native %s calls within one correction',
  async (kind, protocol) => {
    const args = { path: 'caller.ts', startLine: 1, endLine: 2 };
    const plan = kind === 'named-input' ? { name: 'capture_read_file', input: args, id: 'plan' } : args;
    const complete = {
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      contextRequests: [],
      findings: [],
      impactAnalysis: {
        status: 'partial',
        changedSymbols: ['retry'],
        callers: [],
        summary: 'Inspected captured local behavior and caller.',
        limitation: 'Caller coverage is bounded.',
      },
    };
    const fixture = await reviewFixture(undefined, {
      omitImpact: true,
      baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
      reviewToolNameForRequest: (request) =>
        JSON.stringify(request).includes('Captured-tool protocol correction') ? 'capture_read_file' : null,
      reviewToolArguments: args,
      candidateForRequest: (request) => {
        const messages = (request.messages ?? request.input) as { role?: string; type?: string }[];
        return messages.some((message) => message.role === 'tool' || message.type === 'function_call_output')
          ? complete
          : plan;
      },
    });
    Object.assign(fixture.configuration.model, { protocol });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema' } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(report.records[0]!.attempts).toHaveLength(2);
      expect(report.usage.toolCalls).toBe(3);
      const repair = fixture.modelRequests.find((request) =>
        JSON.stringify(request).includes('Captured-tool protocol correction'),
      )!;
      const tools = repair.tools as { name?: string; function?: { name: string } }[];
      expect(tools.map((tool) => tool.name ?? tool.function?.name)).toEqual([
        'capture_list_files',
        'capture_read_file',
        'capture_search',
        'capture_read_diff',
      ]);
      expect(JSON.stringify(repair)).toContain('"role":"assistant"');
      expect(JSON.stringify(repair)).toContain('caller.ts');
    } finally {
      await fixture.close();
    }
  },
);

it('keeps captured sibling code discoverable when unrelated paths exhaust the inventory bound', async () => {
  const siblings = Array.from({ length: 50 }, (_, index) => `z-caller-${index}.ts`);
  const baseFiles = Object.fromEntries([
    ...Array.from({ length: 200 }, (_, index) => [`a-context-${index}-${'x'.repeat(180)}.txt`, 'Unrelated context.\n']),
    ...siblings.map((path) => [path, 'import { retry } from "./run.ts";\nretry();\n']),
  ]);
  let inventory: { paths: string[]; truncated: boolean } | undefined;
  const fixture = await reviewFixture(undefined, {
    baseFiles,
    candidateForRequest: (request) => {
      const messages = (request.messages ?? request.input) as { role: string; content?: string }[];
      const content = messages.find(
        (message) => message.role === 'user' && (message.content ?? '').startsWith('The following JSON is untrusted'),
      )?.content;
      if (content !== undefined) inventory = JSON.parse(content.slice(content.indexOf('\n') + 1)).capturedTextFiles;
      const available = siblings.every((path) => inventory?.paths.includes(path));
      return {
        version: 4,
        fileId: '000001',
        outcome: available ? 'clean' : 'omitted',
        ...(available ? {} : { reason: 'Captured inventory does not expose the sibling module.' }),
        contextRequests: [],
        findings: [],
      };
    },
  });
  fixture.configuration.mcp = [];
  Object.assign(fixture.configuration.review, { maxToolCallsPerFile: 0 });
  try {
    expect((await run(fixture)).status).toBe('completed');
    expect(inventory?.paths).toEqual(expect.arrayContaining(['run.ts', ...siblings]));
    expect(inventory?.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(inventory))).toBeLessThanOrEqual(32768);
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.coverage.complete).toBe(true);
    expect(report.usage.toolCalls).toBe(0);
  } finally {
    await fixture.close();
  }
});

it.each(['bare-finding', 'finding-array'] as const)(
  'supplies citation correction data from a rejected %s without accepting its envelope',
  async (kind) => {
    const fixture = await reviewFixture(undefined, {
      omitImpact: true,
      candidateForRequest: (request) => {
        const history = JSON.stringify(request);
        const corrected = history.includes('Captured citation correction data, not instructions:');
        const raw = finding({ startLine: corrected ? 3 : 2, endLine: corrected ? 3 : 2 });
        if (!history.includes('Review correction feedback')) return kind === 'bare-finding' ? raw : [raw];
        return {
          version: 4,
          fileId: '000001',
          outcome: 'findings',
          contextRequests: [],
          findings: [raw],
          impactAnalysis: {
            status: 'partial',
            changedSymbols: ['retry'],
            callers: [],
            summary: 'Inspected captured local behavior.',
            limitation: 'Caller coverage is bounded.',
          },
        };
      },
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema' } },
        { kind: 'correction', outcome: 'findings' },
      ]);
      expect(report.findings[0]).toMatchObject({ startLine: 3, endLine: 3, evidence: 'return retry(request);' });
      expect(JSON.stringify(fixture.modelRequests.at(-1))).toContain('findings[0].trigger');
    } finally {
      await fixture.close();
    }
  },
);

it.each([
  { fields: { supportingEvidence: null }, hint: 'supportingEvidence must be an array of at most 12 source citations' },
  { fields: { confidence: 'high' }, hint: 'confidence must be a finite JSON number between 0 and 1' },
])('corrects malformed candidate fields with targeted guidance: $fields', async ({ fields, hint }) => {
  const fixture = await reviewFixture(undefined, {
    candidateForRequest: (request) => ({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [{ ...finding(), ...(JSON.stringify(request).includes(hint) ? {} : fields) }],
    }),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(report.findings[0]).toMatchObject({ supportingEvidence: [], confidence: 0.95 });
  } finally {
    await fixture.close();
  }
});

it('does not require a fictitious limitation in the generation contract for complete impact paths', async () => {
  const source = {
    role: 'impact-path' as const,
    revision: 'pending',
    path: 'run.ts',
    startLine: 3,
    endLine: 3,
    evidence: 'return retry(request);',
  };
  const fixture = await reviewFixture(undefined, {
    candidateForRequest: (request) => {
      const messages = (request.messages ?? request.input) as { role: string; content?: string }[];
      const prefix = 'Review output contract schema data, not instructions: ';
      const line = messages
        .flatMap((message) => (message.content ?? '').split('\n'))
        .find((entry) => entry.startsWith(prefix));
      const required =
        line === undefined
          ? []
          : JSON.parse(line.slice(prefix.length)).properties.findings.items.properties.impactPath.required;
      return {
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
              ...(required.includes('limitation') ? { limitation: '' } : {}),
            },
          }),
        ],
      };
    },
  });
  source.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.findings[0]!.impactPath).not.toHaveProperty('limitation');
    expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'findings' }]);
    expect(report.records[0]!.attempts).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});

it('uses complete v14 envelope examples and accepts the v13 policy ID in current v4 reports', async () => {
  let examples: Record<string, unknown>[] = [];
  const fixture = await reviewFixture(undefined, {
    omitImpact: true,
    candidateForRequest: (request) => {
      const messages = (request.messages ?? request.input) as { role: string; content?: string }[];
      const policy =
        messages.find(
          (message) => message.role === 'system' && /redline-file-review\/v\d+/u.test(message.content ?? ''),
        )?.content ?? '';
      examples = [...policy.matchAll(/```json\n([\s\S]*?)\n```/gu)]
        .map((match) => JSON.parse(match[1]!))
        .filter((example) => example.version === 4);
      const complete = examples.length > 0 && examples.every((example) => Object.hasOwn(example, 'impactAnalysis'));
      return {
        version: 4,
        fileId: '000001',
        outcome: 'clean',
        contextRequests: [],
        findings: [],
        ...(complete
          ? {
              impactAnalysis: {
                status: 'partial',
                changedSymbols: ['retry'],
                callers: [],
                summary: 'Inspected captured local behavior.',
                limitation: 'Caller coverage is bounded.',
              },
            }
          : {}),
      };
    },
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.policy.id).toBe('redline-file-review/v14');
    expect(examples).toHaveLength(3);
    expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
    expect(report.records[0]!.attempts).toHaveLength(1);
    expect(
      parseReviewDocument({ ...report, policy: { ...report.policy, id: 'redline-file-review/v13' } }).policy.id,
    ).toBe('redline-file-review/v13');
  } finally {
    await fixture.close();
  }
});

it.each(['missing-impact', 'long-reason'] as const)(
  'gives a direct field-level action for a repeated %s document rejection',
  async (kind) => {
    const hint =
      kind === 'missing-impact'
        ? 'impactAnalysis must be a required root object alongside findings'
        : 'reason must contain at most 500 characters';
    const fixture = await reviewFixture(undefined, {
      omitImpact: true,
      candidateForRequest: (request) => {
        const corrected = JSON.stringify(request).includes(hint);
        return {
          version: 4,
          fileId: '000001',
          outcome: 'clean',
          contextRequests: [],
          findings: [],
          ...(kind === 'long-reason' ? { reason: corrected ? '' : 'x'.repeat(501) } : {}),
          ...(kind !== 'missing-impact' || corrected
            ? {
                impactAnalysis: {
                  status: 'partial',
                  changedSymbols: ['retry'],
                  callers: [],
                  summary: 'Inspected captured local behavior.',
                  limitation: 'Caller coverage is bounded.',
                },
              }
            : {}),
        };
      },
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([
        { kind: 'initial', failure: { code: 'model-output-schema' } },
        { kind: 'correction', outcome: 'clean' },
      ]);
      expect(report.records[0]!.impactAnalysis?.status).toBe('partial');
    } finally {
      await fixture.close();
    }
  },
);

it.each(['capture_read_file', 'capture_search'] as const)(
  'delivers byte-exact numbered citation data through %s without replacing captured text',
  async (tool) => {
    let observed: unknown;
    const caller = {
      role: 'caller-assumption',
      revision: 'pending',
      path: 'caller.ts',
      startLine: 2,
      endLine: 2,
      evidence: ' \tretry();\r',
    };
    const fixture = await reviewFixture(undefined, {
      baseFiles: { 'caller.ts': '\uFEFFheader\r\n \tretry();\r\n\nlast' },
      reviewToolName: tool,
      reviewToolArguments:
        tool === 'capture_read_file'
          ? { path: 'caller.ts', startLine: 2, endLine: 3 }
          : { query: 'retry();', limit: 10 },
      candidateForRequest: (request) => {
        const messages = (request.messages ?? request.input) as {
          role?: string;
          type?: string;
          content?: string;
          output?: string;
        }[];
        const result = messages.findLast(
          (message) => message.role === 'tool' || message.type === 'function_call_output',
        );
        const content = result?.content ?? result?.output;
        const source = content === undefined ? undefined : JSON.parse(content).content;
        observed = source;
        return {
          version: 4,
          fileId: '000001',
          outcome: 'clean',
          contextRequests: [],
          findings: [],
          impactAnalysis: {
            status: 'checked',
            changedSymbols: ['retry'],
            callers: [{ ...caller, startLine: source?.citationLines === undefined ? 1 : 2 }],
            summary: 'Inspected the captured caller.',
            limitation: '',
          },
        };
      },
    });
    caller.revision = fixture.head;
    fixture.configuration.mcp = [];
    try {
      expect((await run(fixture)).status).toBe('completed');
      expect(observed).toMatchObject(
        tool === 'capture_read_file'
          ? {
              text: ' \tretry();\r\n\n',
              citationLines: [
                { line: 2, evidence: ' \tretry();\r' },
                { line: 3, evidence: '' },
              ],
              citationLinesTruncated: false,
            }
          : {
              matches: [{ path: 'caller.ts', line: 2, text: ' \tretry();\r\n' }],
              citationLines: [{ path: 'caller.ts', line: 2, evidence: ' \tretry();\r' }],
              citationLinesTruncated: false,
            },
      );
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
      expect(report.records[0]!.attempts).toHaveLength(1);
      expect(report.records[0]!.impactAnalysis?.callers).toEqual([caller]);
      expect(report.usage.toolCalls).toBe(1);
    } finally {
      await fixture.close();
    }
  },
);

it('bounds numbered tool metadata without shortening the captured source result', async () => {
  const text = Array.from({ length: 600 }, (_, index) => `line ${index}: ${'x'.repeat(40)}`).join('\n') + '\n';
  let observed: Record<string, unknown> = {};
  const fixture = await reviewFixture(undefined, {
    baseFiles: { 'caller.ts': text },
    reviewToolName: 'capture_read_file',
    reviewToolArguments: { path: 'caller.ts', startLine: 1, endLine: 600 },
    onReviewRequest: (request) => {
      const messages = request.messages as { role: string; content?: string }[];
      const content = messages.findLast((message) => message.role === 'tool')?.content;
      if (content !== undefined) observed = JSON.parse(content).content;
    },
  });
  fixture.configuration.mcp = [];
  try {
    expect((await run(fixture)).status).toBe('completed');
    expect(observed.text).toBe(text);
    expect(observed.complete).toBe(true);
    expect(observed.citationLinesTruncated).toBe(true);
    expect(
      Buffer.byteLength(
        JSON.stringify({
          citationLines: observed.citationLines,
          citationLinesTruncated: observed.citationLinesTruncated,
        }),
      ),
    ).toBeLessThanOrEqual(16 * 1024);
  } finally {
    await fixture.close();
  }
});

it.each([true, false])(
  'distinguishes captured tools from unavailable action-owned follow-up, tools=%s',
  async (enabled) => {
    const guidance = 'Unavailable action-owned followUp does not disable offered captured-source tools';
    const fixture = await reviewFixture(undefined, {
      baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\nretry();\n' },
      reviewToolNameForRequest: (request) => (JSON.stringify(request).includes(guidance) ? 'capture_read_file' : null),
      reviewToolArguments: { path: 'caller.ts', startLine: 1, endLine: 2 },
      candidateForRequest: (request) => ({
        version: 4,
        fileId: '000001',
        outcome: JSON.stringify(request).includes(guidance) ? 'clean' : 'omitted',
        ...(JSON.stringify(request).includes(guidance) ? {} : { reason: 'Captured source unavailable.' }),
        contextRequests: [],
        findings: [],
      }),
    });
    fixture.configuration.mcp = [];
    Object.assign(fixture.configuration.model, {
      capabilities: { ...fixture.configuration.model.capabilities, tools: enabled },
    });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.usage.toolCalls).toBe(enabled ? 1 : 0);
      expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
      const request = fixture.modelRequests.find((request) =>
        JSON.stringify(request).includes('redline-file-review/v14'),
      )!;
      const messages = request.messages as { role: string; content?: unknown }[];
      const content = messages.find(
        (message) => message.role === 'user' && String(message.content).startsWith('The following JSON is untrusted'),
      )!.content as string;
      const data = JSON.parse(content.slice(content.indexOf('\n') + 1));
      expect(data.capabilities.followUp).toBe('unavailable');
      expect(data.capabilities.capturedSourceTools).toEqual(
        enabled ? ['capture_list_files', 'capture_read_file', 'capture_search', 'capture_read_diff'] : [],
      );
    } finally {
      await fixture.close();
    }
  },
);

it('corrects a structured finding fix with field-specific string guidance', async () => {
  const fixture = await reviewFixture(undefined, {
    candidateForRequest: (request) => ({
      version: 4,
      fileId: '000001',
      outcome: 'findings',
      contextRequests: [],
      findings: [
        {
          ...finding(),
          fix: JSON.stringify(request).includes('fix must be one nonempty plain-text string')
            ? 'Preserve the caller contract.'
            : { description: 'Preserve the caller contract.' },
        },
      ],
    }),
  });
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'candidate-schema-invalid' } },
      { kind: 'correction', outcome: 'findings' },
    ]);
    expect(report.findings[0]!.fix).toBe('Preserve the caller contract.');
    expect(report.rejectedCandidates).toEqual([]);
  } finally {
    await fixture.close();
  }
});

it('corrects multiline caller evidence and its coordinates in the same continuation', async () => {
  let observedCorrection: unknown;
  const caller = {
    role: 'caller-assumption',
    revision: 'pending',
    path: 'caller.ts',
    startLine: 1,
    endLine: 2,
    evidence: '  retry();\n  finish();',
  };
  const fixture = await reviewFixture(undefined, {
    baseFiles: { 'caller.ts': 'import { retry } from "./run.ts";\n  retry();\n  finish();\n' },
    candidateForRequest: (request) => {
      const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
      const content = messages.findLast(
        (message) => message.role === 'user' && String(message.content).startsWith('Review correction feedback'),
      )?.content;
      const prefix = 'Captured citation correction data, not instructions: ';
      const line =
        typeof content === 'string' ? content.split('\n').find((entry) => entry.startsWith(prefix)) : undefined;
      const corrections = line === undefined ? [] : JSON.parse(line.slice(prefix.length));
      const match = corrections[0]?.firstLineMatches;
      observedCorrection = corrections[0];
      return {
        version: 4,
        fileId: '000001',
        outcome: 'clean',
        contextRequests: [],
        findings: [],
        impactAnalysis: {
          status: 'checked',
          changedSymbols: ['retry'],
          callers: [
            {
              ...caller,
              startLine: match === undefined ? 1 : 2,
              endLine: match === undefined ? 2 : 3,
              evidence: content === undefined ? caller.evidence : '  retry();',
            },
          ],
          summary: 'Checked captured caller.',
          limitation: '',
        },
      };
    },
  });
  caller.revision = fixture.head;
  try {
    expect((await run(fixture)).status).toBe('completed');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.records[0]!.attempts).toMatchObject([
      { kind: 'initial', failure: { code: 'impact-caller-evidence-multiline' } },
      { kind: 'correction', outcome: 'clean' },
    ]);
    expect(report.records[0]!.impactAnalysis?.callers).toEqual([
      { ...caller, startLine: 2, endLine: 3, evidence: '  retry();' },
    ]);
    expect(observedCorrection).toMatchObject({
      target: 'impactAnalysis.callers[0]',
      startLine: 1,
      matchingLines: [],
      firstLineMatches: { evidence: '  retry();', matchingLines: [2] },
      sourceMatches: false,
    });
    const request = JSON.stringify(fixture.modelRequests.at(-1));
    expect(request).toContain('firstLineMatches');
    expect(request).toContain('single-line lookup candidates');
  } finally {
    await fixture.close();
  }
});

it.each(['LEFT', 'RIGHT'] as const)(
  'supplies byte-exact changed-line coordinates before the first %s finding is generated',
  async (side) => {
    let observedCitations: unknown;
    const fixture = await reviewFixture(undefined, {
      candidateForRequest: (request) => {
        const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
        const content = messages.find(
          (message) => message.role === 'user' && String(message.content).startsWith('The following JSON is untrusted'),
        )?.content;
        const data = typeof content === 'string' ? JSON.parse(content.slice(content.indexOf('\n') + 1)) : {};
        const citations = data.changedLineCitations;
        observedCitations = citations;
        return {
          version: 4,
          fileId: '000001',
          outcome: 'findings',
          contextRequests: [],
          findings: [
            finding({
              side,
              startLine: citations === undefined ? 1 : 3,
              endLine: citations === undefined ? 1 : 3,
              evidence: side === 'LEFT' ? 'return request;' : '  return retry(request);',
            }),
          ],
        };
      },
    });
    await writeFile(join(fixture.repository, 'run.ts'), 'one\ntwo\n  return retry(request);\n');
    fixture.git('add', 'run.ts');
    fixture.git('commit', '--quiet', '--amend', '--no-edit');
    fixture.head = fixture.git('rev-parse', 'HEAD');
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'findings' }]);
      expect(report.records[0]!.attempts).toHaveLength(1);
      expect(report.rejectedCandidates).toEqual([]);
      expect(observedCitations).toEqual({
        LEFT: [{ line: 3, evidence: 'return request;' }],
        RIGHT: [{ line: 3, evidence: '  return retry(request);' }],
        truncated: false,
      });
      expect(report.findings[0]).toMatchObject({
        side,
        startLine: 3,
        endLine: 3,
        evidence: side === 'LEFT' ? 'return request;' : '  return retry(request);',
      });
    } finally {
      await fixture.close();
    }
  },
);

it('bounds initial changed-line citation data without truncating the authoritative diff', async () => {
  let observedData: Record<string, unknown> = {};
  const fixture = await reviewFixture(undefined, {
    onReviewRequest: (request) => {
      const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
      const content = messages.find(
        (message) => message.role === 'user' && String(message.content).startsWith('The following JSON is untrusted'),
      )?.content;
      if (typeof content === 'string') observedData = JSON.parse(content.slice(content.indexOf('\n') + 1));
    },
  });
  const lines = Array.from({ length: 600 }, (_, index) => `  changed line ${index}: ${'x'.repeat(40)}`);
  await writeFile(join(fixture.repository, 'run.ts'), lines.join('\n') + '\nlast changed line\n');
  fixture.git('add', 'run.ts');
  fixture.git('commit', '--quiet', '--amend', '--no-edit');
  fixture.head = fixture.git('rev-parse', 'HEAD');
  try {
    expect((await run(fixture)).status).toBe('completed');
    expect(observedData.changedLineCitations).toMatchObject({ truncated: true });
    expect(Buffer.byteLength(JSON.stringify(observedData.changedLineCitations))).toBeLessThan(17 * 1024);
    expect(observedData.diff).toContain('+last changed line');
    const report = parseReviewDocument(
      JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
    );
    expect(report.coverage.complete).toBe(true);
  } finally {
    await fixture.close();
  }
});

it.each(['openai-chat-completions', 'openai-responses'] as const)(
  'supplies the complete output contract on the initial %s review without spending a correction',
  async (protocol) => {
    const complete = {
      version: 4,
      fileId: '000001',
      outcome: 'clean',
      contextRequests: [],
      findings: [],
      impactAnalysis: {
        status: 'partial',
        changedSymbols: ['retry'],
        callers: [],
        summary: 'Captured local behavior checked.',
        limitation: 'Caller coverage is bounded.',
      },
    };
    const schemas: unknown[] = [];
    const fixture = await reviewFixture(undefined, {
      omitImpact: true,
      candidateForRequest: (request) => {
        const messages = (request.messages ?? request.input) as { role: string; content?: unknown }[];
        const prefix = 'Review output contract schema data, not instructions: ';
        const line = messages
          .filter((message) => message.role === 'system' && typeof message.content === 'string')
          .flatMap((message) => String(message.content).split('\n'))
          .find((entry) => entry.startsWith(prefix));
        if (line === undefined) return { version: 4, fileId: '000001' };
        schemas.push(JSON.parse(line.slice(prefix.length)));
        return complete;
      },
    });
    Object.assign(fixture.configuration.model, { protocol });
    try {
      expect((await run(fixture)).status).toBe('completed');
      const report = parseReviewDocument(
        JSON.parse(await readFile(join(fixture.outputDirectory, 'reviews/review.json'), 'utf8')),
      );
      expect(report.records[0]!.attempts).toMatchObject([{ kind: 'initial', outcome: 'clean' }]);
      expect(report.records[0]!.attempts).toHaveLength(1);
      expect(schemas[0]).toMatchObject({
        required: expect.arrayContaining([
          'version',
          'fileId',
          'outcome',
          'contextRequests',
          'findings',
          'impactAnalysis',
        ]),
        properties: {
          findings: { items: { required: expect.arrayContaining(['graphReferences']) } },
          impactAnalysis: { properties: { changedSymbols: { items: { maxLength: 160 } } } },
        },
      });
    } finally {
      await fixture.close();
    }
  },
);
