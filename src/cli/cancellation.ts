import { Deferred, Effect } from 'effect';

/** Keep the other signal handled until interruption has finished releasing command resources. */
export function withCancellation<A, E>(work: Effect.Effect<A, E>): Effect.Effect<A | void, E> {
  return Effect.gen(function* () {
    const cancelled = yield* Deferred.make<void>();
    const cancel = () => Deferred.doneUnsafe(cancelled, Effect.void);
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
      }),
      () => Effect.raceFirst(Deferred.await(cancelled), work),
      () =>
        Effect.sync(() => {
          process.removeListener('SIGINT', cancel);
          process.removeListener('SIGTERM', cancel);
        }),
    );
  });
}
