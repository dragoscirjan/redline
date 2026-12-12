import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Effect } from 'effect';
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
  try {
    await prepare?.(fixture);
    const path = join(fixture.root, 'configuration.json');
    await writeFile(path, JSON.stringify(fixture.configuration));
    const configuration = await Effect.runPromise(
      loadConfiguration({ path, repository: fixture.repository, environment: fixture.environment }),
    );
    const request = {
      repository: fixture.repository,
      base: fixture.base,
      target: target ?? { kind: 'revision' as const, head: fixture.head, comparison: 'direct' as const },
      outputDirectory: fixture.outputDirectory,
    };
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* (yield* ReviewApplication).review(request);
      }).pipe(Effect.provide(createLocalReviewLayer(configuration, request, fixture.environment))),
    );
    return { ...fixture, result };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
