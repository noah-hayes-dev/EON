import { isDeepStrictEqual } from "node:util";
import { sha256Base64Url } from "../infra/crypto-digest.js";
import { isDeeplyFrozenPlainData, isPlainData } from "../shared/immutable-data.js";
import { configPathAffectsReader, projectConfigReadDependencies } from "./read-dependencies.js";
import {
  cloneConfigWithResolutionFacts,
  serializeConfigResolutionFacts,
} from "./resolution-facts.js";
import { stableConfigStringify } from "./runtime-config-snapshot-match.js";
import type { EonConfig } from "./types.eon.js";

export type RuntimeConfigValueFact = {
  value: EonConfig | null;
  fingerprint: string;
  facts: ReturnType<typeof serializeConfigResolutionFacts>;
};
// Diagnostic callers stop at their raw revision; this owner accepts config objects.
// Only immutable identities share hashes across reads.
const immutableConfigHashes = new WeakMap<EonConfig, string>();

export function hashRuntimeConfigValue(value: EonConfig): string {
  const immutable = isDeeplyFrozenPlainData(value);
  const cached = immutable ? immutableConfigHashes.get(value) : undefined;
  if (cached !== undefined) {
    return cached;
  }
  const fingerprint = sha256Base64Url(stableConfigStringify(value));
  if (immutable) {
    immutableConfigHashes.set(value, fingerprint);
  }
  return fingerprint;
}

// A detached publication value proves reuse across mutable clones without trusting their identity.
export function prepareRuntimeConfigValueFact(
  config: EonConfig,
  previous: RuntimeConfigValueFact | null,
): RuntimeConfigValueFact {
  const facts = serializeConfigResolutionFacts(config);
  if (isPlainData(config)) {
    if (previous?.value && isDeepStrictEqual(previous.value, config)) {
      return isDeepStrictEqual(previous.facts, facts) ? previous : { ...previous, facts };
    }
    try {
      const value = cloneConfigWithResolutionFacts(config);
      return {
        value: isDeepStrictEqual(value, config) ? value : null,
        fingerprint: hashRuntimeConfigValue(config),
        facts,
      };
    } catch (error) {
      // Symbols can be serialized by the existing hash contract, but cannot be cloned.
      if (!(error instanceof Error && error.name === "DataCloneError")) {
        throw error;
      }
    }
  }
  return { value: null, fingerprint: hashRuntimeConfigValue(config), facts };
}

export function matchesRuntimeConfigValueFact(
  config: EonConfig,
  fact: RuntimeConfigValueFact,
): boolean {
  return fact.value
    ? isDeepStrictEqual(config, fact.value)
    : hashRuntimeConfigValue(config) === fact.fingerprint;
}

export function matchesRuntimeSourceConfigValueFact(
  config: EonConfig,
  fact: RuntimeConfigValueFact,
): boolean {
  const project = ({ meta, ...values }: EonConfig) => {
    const { lastTouchedVersion: _lastTouchedVersion, ...sourceMeta } = meta ?? {};
    return { ...values, meta: sourceMeta };
  };
  return (
    (matchesRuntimeConfigValueFact(config, fact) ||
      (fact.value !== null && isDeepStrictEqual(project(config), project(fact.value)))) &&
    isDeepStrictEqual(serializeConfigResolutionFacts(config), fact.facts)
  );
}

export function hashModelConfig(config: EonConfig, sourceConfig: EonConfig): string {
  const project = (value: EonConfig) => ({
    config: projectConfigReadDependencies(value, "metadata"),
    facts: serializeConfigResolutionFacts(value, (path) =>
      configPathAffectsReader(path, "metadata"),
    ),
  });
  return sha256Base64Url(
    stableConfigStringify({ runtime: project(config), source: project(sourceConfig) }),
  );
}
