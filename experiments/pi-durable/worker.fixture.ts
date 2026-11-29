import { openExperiment, type ExperimentOptions } from './recovery.ts';

process.umask(0o077);
process.once('message', async (options: ExperimentOptions) => {
  try {
    const experiment = await openExperiment(options);
    let result;
    try { result = await experiment.run(); } finally { await experiment.close(); }
    process.send?.(result);
    process.disconnect();
  } catch {
    process.send?.({ error: 'Experiment failed' });
    process.disconnect();
    process.exitCode = 1;
  }
});
