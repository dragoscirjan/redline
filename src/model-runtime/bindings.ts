import { Effect } from 'effect';
import { credentialReference, type ReviewConfiguration } from '../application/configuration.ts';
import { parseModelBinding, text } from './contracts.ts';
import type { CredentialReference, ModelDriver, ResolvedModelBinding, SelectedCredential } from './types.ts';

export class ModelBindingResolver {
  private readonly credentials: Readonly<Record<string, string>>;
  constructor(credentials: Readonly<Record<string, string>> = {}) {
    this.credentials = Object.freeze({ ...credentials });
  }
  resolve(
    configuration: ReviewConfiguration,
    drivers: readonly ModelDriver[],
  ): Effect.Effect<ResolvedModelBinding, Error> {
    const resolveCredential = (reference: CredentialReference) => this.resolveCredential(reference);
    return Effect.gen(function* () {
      const selected = configuration.model;
      const credential = yield* resolveCredential(selected.credential);
      const binding = {
        id: selected.id,
        driver: selected.driver,
        protocol: selected.protocol,
        provider: selected.provider,
        baseURL: selected.baseURL,
        model: selected.model,
        capabilities: selected.capabilities,
      };
      const resolved = yield* Effect.try({
        try: () => parseModelBinding({ ...binding, credential }),
        catch: () => new Error('Invalid selected binding'),
      });
      const matches = yield* Effect.forEach(drivers, (driver) =>
        driver.capabilities(resolved).pipe(
          Effect.map(
            (capabilities) => capabilities.driver === resolved.driver && capabilities.protocol === resolved.protocol,
          ),
          Effect.catch(() => Effect.succeed(false)),
        ),
      );
      if (matches.filter(Boolean).length !== 1)
        return yield* Effect.fail(new Error('Selected model driver unavailable or ambiguous'));
      return resolved;
    });
  }
  resolveCredential(reference: CredentialReference): Effect.Effect<SelectedCredential, Error> {
    return Effect.gen({ self: this }, function* () {
      const selected = yield* credentialReference(reference);
      if (selected.kind === 'none') return { kind: 'none' } as const;
      const value = Object.hasOwn(this.credentials, selected.reference)
        ? this.credentials[selected.reference]
        : undefined;
      const checked = yield* Effect.try({
        try: () => text(value, 'invalid-binding', 16384),
        catch: () => new Error('Selected credential unavailable'),
      });
      if (checked === '') return yield* Effect.fail(new Error('Selected credential unavailable'));
      return { kind: 'api-key', value: checked } as const;
    }).pipe(Effect.mapError(() => new Error('Selected credential unavailable')));
  }
}
