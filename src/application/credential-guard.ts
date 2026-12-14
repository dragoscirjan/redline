import { Effect } from 'effect';
import { credentialRedactionValues } from '../mcp/contracts.ts';
import { exposesCredential } from '../model-runtime/drivers/openai/transport.ts';
import { ModelFailure, type ModelDriver } from '../model-runtime/types.ts';

/** Guard every application dispatch, including opaque native continuation and tool results. */
export function guardSelectedCredentials(
  driver: ModelDriver,
  credentials: Readonly<Record<string, string>>,
): ModelDriver {
  const secrets = credentialRedactionValues(credentials);
  return {
    capabilities: (binding) => driver.capabilities(binding),
    generate: (binding, request) =>
      Effect.try({
        try: () => secrets.some((secret) => exposesCredential(request, secret)),
        catch: () => new ModelFailure('credential-exposure'),
      }).pipe(
        Effect.flatMap((exposed) =>
          exposed ? Effect.fail(new ModelFailure('credential-exposure')) : driver.generate(binding, request),
        ),
      ),
  };
}
