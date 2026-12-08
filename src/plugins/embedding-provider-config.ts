import {
  findNormalizedProviderValue,
  normalizeProviderId,
} from "@openclaw/model-catalog-core/provider-id";
import type { EonConfig } from "../config/types.eon.js";

/** Provider id for OpenAI-compatible remote embedding servers. */
export const OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID = "openai-compatible";
export const OPENAI_COMPATIBLE_MODEL_APIS: ReadonlySet<string> = new Set([
  "openai-completions",
  "openai-responses",
]);

/** Reads a configured provider's backing API id when runtime lookup should follow an alias. */
export function resolveConfiguredGenericEmbeddingProviderId(
  providerId: string,
  cfg?: EonConfig,
): string | undefined {
  const providers = cfg?.models?.providers;
  const providerConfig =
    providers?.[providerId] ?? findNormalizedProviderValue(providers, providerId);
  if (!providerConfig) {
    return undefined;
  }
  const api = providerConfig.api?.trim();
  const normalizedApi = api ? normalizeProviderId(api) : undefined;
  const resolvedProviderId = normalizedApi
    ? OPENAI_COMPATIBLE_MODEL_APIS.has(normalizedApi)
      ? OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID
      : normalizedApi
    : providerConfig.baseUrl?.trim()
      ? OPENAI_COMPATIBLE_EMBEDDING_PROVIDER_ID
      : undefined;
  return resolvedProviderId && resolvedProviderId !== normalizeProviderId(providerId)
    ? resolvedProviderId
    : undefined;
}
