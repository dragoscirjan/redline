import { Effect } from 'effect';
import { PROVIDER_CATALOG } from './provider-catalog.generated.ts';

interface CatalogConnection {
  readonly api: string;
  readonly baseURL: string;
}
interface CatalogProvider {
  readonly id: string;
  readonly name: string;
  readonly apis: readonly string[];
  readonly connections: readonly CatalogConnection[];
}

/** Bundled data only. No SDK, credential discovery, model calls, or catalog refresh. */
export function providerCatalog(): readonly CatalogProvider[] {
  return PROVIDER_CATALOG;
}
const compatible = (entry: CatalogConnection) => entry.api === 'openai-completions' || entry.api === 'openai-responses';
export function apiKeyProviders() {
  return providerCatalog().map((provider) => ({
    id: provider.id,
    name: provider.name,
    available: provider.connections.some(compatible),
  }));
}
export class ProviderCatalogUnavailable extends Error {
  constructor() {
    super('Provider catalog has no compatible API for the existing runtime');
  }
}

export interface BundledModel {
  readonly id: string;
  readonly name: string;
}

/** Model names are loaded only for interactive selection, never from an account or endpoint. */
export function bundledModels(provider: string): Effect.Effect<readonly BundledModel[], Error> {
  if (provider === 'local') return Effect.succeed([]);
  return Effect.tryPromise(() => import('./provider-models.generated.ts')).pipe(
    Effect.map(({ PROVIDER_MODELS }) => PROVIDER_MODELS.find((entry) => entry.provider === provider)?.models ?? []),
  );
}

/** Translate metadata into the two already implemented configuration protocols. */
export function catalogConnection(provider: string, protocol?: 'openai-chat-completions' | 'openai-responses') {
  if (provider === 'local') return { protocol: protocol ?? 'openai-chat-completions', baseURL: '' };
  const entry = providerCatalog().find((candidate) => candidate.id === provider);
  const api = protocol === 'openai-chat-completions' ? 'openai-completions' : protocol;
  const connections =
    entry?.connections.filter(
      (connection) => compatible(connection) && (api === undefined || connection.api === api),
    ) ?? [];
  const selected = connections.find((connection) => connection.api === 'openai-completions') ?? connections[0];
  if (!selected) throw new ProviderCatalogUnavailable();
  return {
    protocol:
      selected.api === 'openai-completions' ? ('openai-chat-completions' as const) : ('openai-responses' as const),
    baseURL: selected.baseURL,
  };
}
