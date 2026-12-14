import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect, Exit } from 'effect';
import { createLocalReviewLayer } from '../application/composition.ts';
import { loadConfiguration } from '../application/configuration.ts';
import { reviewFixture } from '../application/review.fixture.ts';
import { ReviewApplication, type ReviewTarget } from '../application/review.ts';

export async function presentationFixture(
  candidate?: unknown,
  options?: Parameters<typeof reviewFixture>[1],
  prepare?: (fixture: Awaited<ReturnType<typeof reviewFixture>>) => Promise<void>,
  target?: ReviewTarget,
) {
  const fixture = await reviewFixture(candidate, options);
  const failure = (error: unknown) => (error instanceof Error ? error : new Error('Presentation fixture failed'));
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.tryPromise({ try: () => prepare?.(fixture) ?? Promise.resolve(), catch: failure });
      const path = join(fixture.root, 'configuration.json');
      yield* Effect.tryPromise({ try: () => writeFile(path, JSON.stringify(fixture.configuration)), catch: failure });
      const configuration = yield* loadConfiguration({
        path,
        repository: fixture.repository,
        environment: fixture.environment,
      });
      const request = {
        repository: fixture.repository,
        base: fixture.base,
        target: target ?? { kind: 'revision' as const, head: fixture.head, comparison: 'direct' as const },
        outputDirectory: fixture.outputDirectory,
      };
      const result = yield* ReviewApplication.use((application) => application.review(request)).pipe(
        Effect.provide(createLocalReviewLayer(configuration, request, fixture.environment)),
      );
      return { ...fixture, result };
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Effect.tryPromise({ try: () => fixture.close(), catch: failure }) : Effect.void,
      ),
    ),
  );
}
