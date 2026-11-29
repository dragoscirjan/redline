import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRegistry, defineExtension, defineTask, Harness, type NextTaskState } from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';

export type Identity = { capture: string; configuration: string; policy: string };
export type Authorization = {
  version: 1;
  identity: Identity;
  endpoint: string;
  replay: 'safe' | 'unsafe';
  maxAttempts: number;
  deadline: number;
};
export type ProbeResult = {
  status: 'completed' | 'expired' | 'exhausted' | 'interrupted' | 'cancelled' | 'failed';
  attempts: number;
  completedSteps: number;
};
export type ExperimentOptions = { directory: string; identity: Identity; start?: Authorization };
export type Experiment = {
  run(): Promise<ProbeResult>;
  cancel(): Promise<void>;
  close(): Promise<void>;
};
type Checkpoint = { attempts: number; completedSteps: number } & ({ phase: 'ready' } | { phase: 'calling' });
const context = BACKGROUND_CONTEXT;
const taskName = 'redline.experiment.pi-durable';

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function label(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{1,64}$/u.test(value);
}
function parseIdentity(value: unknown): Identity {
  if (!object(value) || Object.keys(value).length !== 3 || !label(value.capture)
    || !label(value.configuration) || !label(value.policy)) throw new Error('Invalid experiment identity');
  return { capture: value.capture, configuration: value.configuration, policy: value.policy };
}
function parseAuthorization(value: unknown): Authorization {
  if (!object(value) || Object.keys(value).length !== 6 || value.version !== 1
    || typeof value.endpoint !== 'string' || value.endpoint.length > 128
    || (value.replay !== 'safe' && value.replay !== 'unsafe')
    || typeof value.maxAttempts !== 'number' || !Number.isInteger(value.maxAttempts) || value.maxAttempts < 1 || value.maxAttempts > 4
    || typeof value.deadline !== 'number' || !Number.isSafeInteger(value.deadline)) throw new Error('Invalid experiment authorization');
  const endpoint = new URL(value.endpoint);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || !endpoint.port
    || endpoint.pathname !== '/probe' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Only the loopback probe endpoint is permitted');
  }
  return { version: 1, identity: parseIdentity(value.identity), endpoint: endpoint.href,
    replay: value.replay, maxAttempts: value.maxAttempts, deadline: value.deadline };
}
function parseCheckpoint(value: unknown): Checkpoint {
  if (!object(value) || Object.keys(value).length !== 3 || (value.phase !== 'ready' && value.phase !== 'calling')
    || typeof value.attempts !== 'number' || !Number.isInteger(value.attempts) || value.attempts < 0 || value.attempts > 4
    || typeof value.completedSteps !== 'number' || !Number.isInteger(value.completedSteps)
    || value.completedSteps < 0 || value.completedSteps > 2 || value.completedSteps > value.attempts) {
    throw new Error('Invalid experiment checkpoint');
  }
  return { phase: value.phase, attempts: value.attempts, completedSteps: value.completedSteps };
}
function parseResult(value: unknown): ProbeResult {
  if (!object(value) || Object.keys(value).length !== 3) throw new Error('Invalid experiment result');
  const counters = parseCheckpoint({ phase: 'ready', attempts: value.attempts, completedSteps: value.completedSteps });
  switch (value.status) {
    case 'completed':
      if (counters.completedSteps !== 2) throw new Error('Incomplete experiment result');
      return { status: value.status, attempts: counters.attempts, completedSteps: counters.completedSteps };
    case 'expired': case 'exhausted': case 'interrupted': case 'cancelled': case 'failed':
      return { status: value.status, attempts: counters.attempts, completedSteps: counters.completedSteps };
    default: throw new Error('Invalid experiment result');
  }
}

function terminal(status: ProbeResult['status'], checkpoint: Checkpoint): NextTaskState<Checkpoint, ProbeResult> {
  return { status: 'terminal', outcome: { status: 'completed', result: {
    status, attempts: checkpoint.attempts, completedSteps: checkpoint.completedSteps,
  } } };
}

const Probe = defineTask<Authorization, Checkpoint, ProbeResult>({
  name: taskName, version: 1,
  initial: () => ({ phase: 'ready', attempts: 0, completedSteps: 0 }),
  phases: {
    ready: async (task, runtime, taskContext) => {
      const checkpoint = task.state.checkpoint;
      if (runtime.now() >= task.input.deadline) {
        await runtime.commit(() => terminal('expired', checkpoint), taskContext);
      } else if (checkpoint.completedSteps === 2) {
        await runtime.commit(() => terminal('completed', checkpoint), taskContext);
      } else if (checkpoint.attempts >= task.input.maxAttempts) {
        await runtime.commit(() => terminal('exhausted', checkpoint), taskContext);
      } else {
        await runtime.commit(() => ({ status: 'running', checkpoint: {
          ...checkpoint, phase: 'calling', attempts: checkpoint.attempts + 1,
        } }), taskContext);
      }
    },
    calling: async (task, runtime, taskContext) => {
      const checkpoint = task.state.checkpoint;
      if (runtime.now() >= task.input.deadline) {
        await runtime.commit(() => terminal('expired', checkpoint), taskContext);
        return;
      }
      if ((task.restarts ?? 0) > 0) {
        if (task.input.replay !== 'safe') {
          await runtime.commit(() => terminal('interrupted', checkpoint), taskContext);
          return;
        }
        // A committed intent can already have reached the external service.
        await runtime.commit(() => ({ status: 'running', checkpoint: { ...checkpoint, phase: 'ready' } }), taskContext);
        return;
      }
      try {
        const response = await fetch(task.input.endpoint, {
          method: 'POST', redirect: 'error',
          signal: AbortSignal.any([runtime.signal, AbortSignal.timeout(Math.max(1, task.input.deadline - runtime.now()))]),
          headers: { 'x-probe-step': String(checkpoint.completedSteps), 'idempotency-key': `${task.id}:${checkpoint.completedSteps}` },
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error('Loopback probe failed');
      } catch {
        if (runtime.signal.aborted) throw new Error('Probe invocation aborted');
        await runtime.commit(() => terminal(runtime.now() >= task.input.deadline ? 'expired' : 'failed', checkpoint), taskContext);
        return;
      }
      await runtime.commit(() => ({ status: 'running', checkpoint: {
        ...checkpoint, phase: 'ready', completedSteps: checkpoint.completedSteps + 1,
      } }), taskContext);
    },
  },
  abort: async (task, runtime, taskContext) => {
    await runtime.commit(() => terminal('cancelled', task.state.checkpoint), taskContext);
  },
});

async function checkStorage(directory: string): Promise<void> {
  const root = await lstat(directory);
  if (!root.isDirectory() || (process.platform !== 'win32' && (root.mode & 0o077) !== 0)) {
    throw new Error('Experiment storage must be a private directory, not a symlink');
  }
  let size = 0;
  for (const name of ['session.sqlite', 'session.sqlite-wal', 'session.sqlite-shm', 'session.sqlite-journal']) {
    try {
      const file = await lstat(join(directory, name));
      if (!file.isFile() || file.nlink !== 1) throw new Error('Experiment storage must contain regular files without symlinks or hardlinks');
      size += file.size;
    } catch (error) {
      if (!object(error) || error.code !== 'ENOENT') throw error;
    }
  }
  if (size > 4 * 1024 * 1024) throw new Error('Experiment storage exceeds its 4 MiB bound');
}

/** Inactive synthetic probe. The caller must guarantee one writer per temporary directory. */
export async function openExperiment(options: ExperimentOptions): Promise<Experiment> {
  const expected = parseIdentity(options.identity);
  const admission = options.start === undefined ? undefined : parseAuthorization(options.start);
  if (admission !== undefined && (admission.deadline <= Date.now() || admission.deadline > Date.now() + 60_000)) {
    throw new Error('Experiment deadline must be within the next minute');
  }
  await checkStorage(options.directory);
  const registry = createRegistry();
  registry.install(defineExtension({ name: 'redline-durable-experiment', tasks: [Probe] }));
  // No providers, credential files, telemetry adapter, environment, tools, or model requests.
  const harness = await Harness.open(await openNodeSqliteStorage(join(options.directory, 'session.sqlite')),
    { models: createModels(), registry }, context);
  const find = async () => harness.commit(tx => tx.scanTasks({}, 2), context);
  try {
    let page = await find();
    if (admission !== undefined) {
      if (page.items.length !== 0) throw new Error('Experiment already admitted');
      const input = admission;
      if (JSON.stringify(input.identity) !== JSON.stringify(expected)) throw new Error('Experiment identity mismatch');
      const root = await harness.root(context);
      await root.commit(tx => tx.createTask(Probe, input, { ownership: { kind: 'conversation' } }), context);
      page = await find();
    }
    const task = page.items[0];
    if (task === undefined || page.items.length !== 1 || page.next !== undefined || task.kind !== taskName || task.version !== 1) {
      throw new Error('Expected one compatible admitted experiment');
    }
    const input = parseAuthorization(task.input);
    if (JSON.stringify(input.identity) !== JSON.stringify(expected)) throw new Error('Experiment identity mismatch');
    if (task.state.status !== 'terminal') {
      const checkpoint = parseCheckpoint(task.state.checkpoint);
      if (checkpoint.attempts > input.maxAttempts || (checkpoint.phase === 'calling' && (checkpoint.attempts === 0 || checkpoint.completedSteps === 2))) {
        throw new Error('Invalid experiment checkpoint budget');
      }
    }
    const run = async (): Promise<ProbeResult> => {
      const settled = await harness.waitForTask(task.id, context);
      if (settled.state.outcome.status !== 'completed') throw new Error('Experiment did not complete');
      await checkStorage(options.directory);
      return parseResult(settled.state.outcome.result);
    };
    return { run, cancel: async () => { await harness.abortTask(task.id, context); }, close: async () => harness.close(context) };
  } catch (error) { await harness.close(context); throw error; }
}
