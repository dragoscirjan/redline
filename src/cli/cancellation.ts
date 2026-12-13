import { Effect } from 'effect';

/** Race against the active command so a signal interrupts its Effect fiber. */
export const cancellation = Effect.callback<void>((resume) => {
  const remove = () => {
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  };
  const cancel = () => {
    remove();
    resume(Effect.void);
  };
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  return Effect.sync(remove);
});
