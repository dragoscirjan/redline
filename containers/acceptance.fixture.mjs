/** Opt-in, synthetic-only image acceptance. Never copied into the production image. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const modelKey = 'synthetic-container-model-key';
const toolKey = 'synthetic-container-tool-key';
const source = 'one\ntwo\nreturn retry(request);\n';
const scenarios = [
  'chat',
  'responses',
  'invalid-evidence',
  'credential-response',
  'model-budget',
  'deadline',
  'configuration',
  'retain',
  'cancel-int',
  'cancel-term',
];
const configuration = (protocol = 'openai-chat-completions') => ({
  version: 1,
  profile: 'local',
  bindings: [
    {
      id: 'candidate',
      driver: 'openai',
      protocol,
      provider: 'loopback',
      baseURL: 'http://127.0.0.1:43121/v1',
      model: 'synthetic-model',
      credential: { kind: 'api-key', reference: 'FIXTURE_MODEL_KEY' },
      capabilities: {
        tools: true,
        strictJson: false,
        temperature: false,
        reasoningEfforts: ['high'],
        reasoningSummaries: [],
      },
      controls: {
        maxOutputTokens: 4096,
        reasoning: { effort: 'high' },
        limits: {
          timeoutMs: 20000,
          maxRequestBytes: 1048576,
          maxResponseBytes: 1048576,
          toolTimeoutMs: 5000,
          maxToolResultBytes: 65536,
        },
      },
    },
  ],
  roles: { warmup: 'candidate', review: 'candidate' },
  run: {
    timeoutMs: 60000,
    maxModelCalls: 20,
    maxToolCalls: 20,
    maxOutputTokens: 20000,
    maxRequestBytes: 16777216,
    maxResponseBytes: 16777216,
    maxConversationBytes: 2097152,
  },
  review: { findingScope: 'defects', concurrency: 1, maxAttempts: 2, timeoutIncrementMs: 100 },
  mcp: [
    {
      id: 'fixture',
      required: true,
      tools: [{ name: 'echo', readOnly: true }],
      transport: {
        kind: 'http',
        url: 'http://127.0.0.1:43121/mcp',
        headers: {},
        credentials: { authorization: 'FIXTURE_TOOL_KEY' },
      },
    },
  ],
  warmup: { components: {}, indexing: { mode: 'disabled' } },
});
function git(repository, args) {
  const result = spawnSync(
    'git',
    [
      '-C',
      repository,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Synthetic',
        GIT_AUTHOR_EMAIL: 'test@localhost',
        GIT_COMMITTER_NAME: 'Synthetic',
        GIT_COMMITTER_EMAIL: 'test@localhost',
      },
      maxBuffer: 1048576,
      timeout: 10000,
    },
  );
  assert.equal(result.status, 0, 'Fixture Git operation failed');
  return result.stdout.trim();
}
function prepare(root) {
  const repository = join(root, 'repository');
  for (const name of ['repository', 'configuration', 'artifacts']) mkdirSync(join(root, name), { mode: 0o700 });
  git(repository, ['init', '--quiet', '--template=']);
  writeFileSync(join(repository, 'run.ts'), 'one\ntwo\nreturn request;\n');
  writeFileSync(join(repository, 'blocked.json'), JSON.stringify(configuration()));
  git(repository, ['add', '.']);
  git(repository, ['commit', '--quiet', '-m', 'base']);
  const base = git(repository, ['rev-parse', 'HEAD']);
  writeFileSync(join(repository, 'run.ts'), source);
  git(repository, ['add', 'run.ts']);
  git(repository, ['commit', '--quiet', '-m', 'head']);
  const head = git(repository, ['rev-parse', 'HEAD']);
  writeFileSync(join(root, 'configuration/identity.json'), JSON.stringify({ base, head }));
  for (const scenario of scenarios) {
    const value = configuration(scenario === 'responses' ? 'openai-responses' : 'openai-chat-completions');
    if (scenario === 'model-budget') value.run.maxModelCalls = 1;
    if (scenario === 'deadline') value.run.timeoutMs = 1000;
    writeFileSync(join(root, 'configuration', scenario + '.json'), JSON.stringify(value));
  }
  console.log(JSON.stringify({ kind: 'synthetic-fixture', base, head }));
}
function finding(scenario) {
  return {
    title: scenario === 'credential-response' ? 'Returned ' + modelKey : 'The retry drops the signal. ' + toolKey,
    dimensions: ['correctness', 'operational'],
    category: 'correctness',
    classification: 'defect',
    severity: 'high',
    confidence: 0.95,
    side: 'RIGHT',
    startLine: 3,
    endLine: 3,
    evidence: scenario === 'invalid-evidence' ? 'invented source' : 'return retry(request);',
    supportingEvidence: [],
    graphReferences: [],
    impactPath: { status: 'unresolved', steps: [], limitation: 'Only the changed function is available.' },
    behavioralContract: 'Cancellation must reach each network request.',
    failureScenario: 'A cancelled operation retries its network request.',
    reachability: 'The retry branch runs after a transient failure.',
    rootCause: 'The retry does not receive the signal.',
    impact: 'The operation continues after cancellation.',
    blastRadius: 'Retried requests.',
    reversibility: 'reversible',
    assumptions: [],
    counterEvidence: [],
    uncertainty: 'The caller is not present in the supplied context.',
    fix: 'Forward the cancellation signal to the retry.',
    regressionTest: 'Cancel a request before its retry begins.',
    verification: { status: 'unverified', reason: 'Independent verification has not run.' },
    remediationStatus: 'guidance',
  };
}
function send(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}
async function execute(args, environment, onChild) {
  const child = spawn('node', ['/opt/redline/bin/redline.mjs', ...args], {
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  onChild(child);
  let stdout = '',
    stderr = '',
    bytes = 0;
  const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
  for (const [stream, append] of [
    [
      child.stdout,
      (text) => {
        stdout += text;
      },
    ],
    [
      child.stderr,
      (text) => {
        stderr += text;
      },
    ],
  ]) {
    stream.on('data', (data) => {
      bytes += data.length;
      if (bytes > 1048576) child.kill('SIGKILL');
      else append(data.toString('utf8'));
    });
  }
  try {
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}
async function run(scenario) {
  assert(scenarios.includes(scenario), 'Unknown synthetic scenario');
  assert.equal(process.getuid(), 1000);
  assert(!existsSync('/opt/redline/node_modules/typescript'));
  assert(!existsSync('/opt/redline/node_modules/vitest'));
  for (const path of ['archive', 'src.pre-v4', 'containers', 'src']) assert(!existsSync('/opt/redline/' + path));
  for (const name of ['core-policy', 'file-reporting', 'native-impact', 'review-phases']) {
    assert(readFileSync('/opt/redline/prompts/v13/' + name + '.md', 'utf8').length > 0);
  }
  assert.throws(() => writeFileSync('/repository/run.ts', 'unexpected'), { code: 'EROFS' });
  assert.throws(() => writeFileSync('/opt/redline/unexpected', 'unexpected'), { code: 'EROFS' });
  const before = createHash('sha256').update(readFileSync('/repository/.git/index')).digest('hex');
  const { base, head } = JSON.parse(readFileSync('/config/identity.json', 'utf8'));
  const args = [
    'review',
    '--repository',
    '/repository',
    '--base',
    base,
    '--head',
    head,
    '--comparison',
    'direct',
    '--config',
    scenario === 'configuration' ? '/repository/blocked.json' : '/config/' + scenario + '.json',
    '--output',
    '/artifacts/' + scenario,
  ];
  const environment = {
    PATH: process.env.PATH,
    HOME: '/tmp',
    NODE_ENV: 'production',
    REDLINE_ENV: 'node',
    FIXTURE_MODEL_KEY: modelKey,
    FIXTURE_TOOL_KEY: toolKey,
    OPENAI_API_KEY: 'synthetic-unselected-key',
  };
  let child,
    modelCalls = 0,
    toolCalls = 0,
    toolSent = false,
    cancelledRequest;
  const fixtureErrors = [];
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST') {
        response.writeHead(405);
        response.end();
        return;
      }
      let text = '';
      for await (const chunk of request) {
        text += chunk;
        if (Buffer.byteLength(text) > 1048576) throw new Error('Fixture request exceeded bound');
      }
      const body = JSON.parse(text);
      if (request.url === '/mcp') {
        assert.equal(request.headers.authorization, toolKey);
        assert(!text.includes(modelKey));
        if (body.id === undefined) {
          response.writeHead(202);
          response.end();
          return;
        }
        let result;
        if (body.method === 'initialize')
          result = {
            protocolVersion: body.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'synthetic-container-mcp', version: '1' },
          };
        else if (body.method === 'tools/list')
          result = {
            tools: [
              {
                name: 'echo',
                description: 'Synthetic echo',
                inputSchema: {
                  type: 'object',
                  properties: { value: { type: 'string' } },
                  required: ['value'],
                  additionalProperties: false,
                },
              },
            ],
          };
        else if (body.method === 'tools/call') {
          toolCalls++;
          result = { content: [{ type: 'text', text: 'Synthetic MCP response.' }] };
        } else throw new Error('Unexpected MCP method');
        send(response, { jsonrpc: '2.0', id: body.id, result });
        return;
      }
      assert(['/v1/chat/completions', '/v1/responses'].includes(request.url));
      assert.equal(request.headers.authorization, 'Bearer ' + modelKey);
      assert(!text.includes(toolKey));
      modelCalls++;
      const responses = request.url.endsWith('/responses');
      assert.equal(responses ? body.reasoning.effort : body.reasoning_effort, 'high');
      const review = JSON.stringify(body.messages ?? body.input).includes('redline-file-review/v13');
      if (review && (scenario.startsWith('cancel-') || scenario === 'deadline')) {
        cancelledRequest = new Promise((resolve) => response.once('close', resolve));
        if (scenario !== 'deadline') child.kill(scenario === 'cancel-int' ? 'SIGINT' : 'SIGTERM');
        return;
      }
      const tool =
        review &&
        !toolSent &&
        body.tools?.find((entry) => (entry.function?.name ?? entry.name ?? '').startsWith('mcp_'));
      if (tool) toolSent = true;
      const name = tool?.function?.name ?? tool?.name;
      const candidate = {
        version: 4,
        fileId: '000001',
        outcome: 'findings',
        contextRequests: [],
        findings: [finding(scenario)],
        impactAnalysis: {
          status: 'not-applicable',
          changedSymbols: [],
          callers: [],
          summary: 'Synthetic acceptance, not independent analysis.',
          limitation: '',
        },
      };
      const content = JSON.stringify(
        review
          ? candidate
          : {
              summary: 'Synthetic readiness.',
              components: Object.fromEntries(
                ['cgc', 'gitnexus', 'sequential-thinking', 'context-mode'].map((id) => [
                  id,
                  { available: true, detail: 'Synthetic claim.' },
                ]),
              ),
            },
      );
      if (responses)
        send(response, {
          id: 'fixture-response',
          object: 'response',
          model: 'synthetic-model',
          status: 'completed',
          output: tool
            ? [
                {
                  type: 'function_call',
                  id: 'fixture-tool',
                  call_id: 'fixture-tool',
                  status: 'completed',
                  name,
                  arguments: '{"value":"probe"}',
                },
              ]
            : [
                {
                  type: 'message',
                  id: 'fixture-message',
                  status: 'completed',
                  role: 'assistant',
                  content: [{ type: 'output_text', text: content, annotations: [] }],
                },
              ],
          usage: { input_tokens: 13, output_tokens: 9, total_tokens: 22 },
        });
      else
        send(response, {
          id: 'fixture-chat',
          object: 'chat.completion',
          model: 'synthetic-model',
          choices: [
            {
              index: 0,
              finish_reason: tool ? 'tool_calls' : 'stop',
              message: tool
                ? {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      { id: 'fixture-tool', type: 'function', function: { name, arguments: '{"value":"probe"}' } },
                    ],
                  }
                : { role: 'assistant', content },
            },
          ],
          usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
        });
    } catch (error) {
      fixtureErrors.push(error);
      send(response, { error: 'Synthetic fixture rejected a request.' }, 500);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(43121, '127.0.0.1', resolve);
  });
  try {
    const result = await execute(args, environment, (value) => {
      child = value;
    });
    const expected =
      scenario === 'configuration'
        ? 2
        : scenario.startsWith('cancel-')
          ? 130
          : ['invalid-evidence', 'credential-response', 'model-budget', 'deadline'].includes(scenario)
            ? 1
            : 0;
    assert.equal(fixtureErrors.length, 0, 'Synthetic fixture rejected a request');
    assert.equal(result.code, expected, 'Unexpected CLI exit for ' + scenario + ': ' + result.stdout + result.stderr);
    assert(!result.stdout.includes('\u001b'));
    for (const secret of [modelKey, toolKey, environment.OPENAI_API_KEY])
      assert(!(result.stdout + result.stderr).includes(secret));
    if (scenario === 'configuration') assert.equal(modelCalls, 0);
    else if (scenario.startsWith('cancel-') || scenario === 'deadline') {
      assert(cancelledRequest, 'Cancellation must start during the review request');
      assert(!result.stdout.includes('Review completed.'));
      let timer;
      try {
        await Promise.race([
          cancelledRequest,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('SDK connection did not close after cancellation')), 2000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    } else {
      const directory = '/artifacts/' + scenario + '/reviews';
      const report = JSON.parse(readFileSync(join(directory, 'review.json'), 'utf8'));
      assert.equal(report.status, expected === 0 ? 'completed' : 'incomplete');
      assert.equal(report.coverage.complete, expected === 0);
      assert.equal(report.verdict.status, expected === 0 ? 'blocked' : 'inconclusive');
      assert.equal(report.findings.length, expected === 0 ? 1 : 0);
      if (expected === 0) {
        assert.equal(report.findings[0].evidence, 'return retry(request);');
        assert(report.findings[0].title.includes('[REDACTED]'));
        assert(toolCalls > 0);
      }
      const saved = readdirSync(directory)
        .map((name) => readFileSync(join(directory, name), 'utf8'))
        .join('\n');
      assert(readFileSync(join(directory, 'review.md'), 'utf8').includes(report.status));
      for (const secret of [modelKey, toolKey]) assert(!saved.includes(secret));
      assert.equal(readFileSync('/artifacts/' + scenario + '/source/run.ts', 'utf8'), source);
      if (scenario === 'retain') {
        const calls = modelCalls;
        const repeat = await execute(args, environment, (value) => {
          child = value;
        });
        assert.equal(repeat.code, 1);
        assert.equal(modelCalls, calls);
        assert.equal(
          readdirSync(directory)
            .map((name) => readFileSync(join(directory, name), 'utf8'))
            .join('\n'),
          saved,
        );
      }
    }
    assert.equal(createHash('sha256').update(readFileSync('/repository/.git/index')).digest('hex'), before);
    assert.equal(readFileSync('/repository/run.ts', 'utf8'), source);
    console.log(
      JSON.stringify({
        kind: 'synthetic-container-acceptance',
        scenario,
        cliExitCode: result.code,
        modelCalls,
        toolCalls,
        sourceUnchanged: true,
      }),
    );
  } finally {
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
const [mode, argument] = process.argv.slice(2);
if (mode === 'prepare' && argument?.startsWith('/')) prepare(argument);
else if (mode === 'run') await run(argument);
else throw new Error('Usage: node containers/acceptance.fixture.mjs prepare <absolute-root> | run <scenario>');
