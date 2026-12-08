import type { EonConfig } from "../../config/types.eon.js";

// Reply completeness is process-local metadata. Keep it off config objects so
// frozen runtime snapshots and identity-keyed caches remain valid.
const replyConfigRuntimeModes = new WeakMap<EonConfig, "fast" | "full">();

export function markReplyConfigRuntimeMode<T extends EonConfig>(
  config: T,
  runtimeMode: "fast" | "full",
): T {
  replyConfigRuntimeModes.set(config, runtimeMode);
  return config;
}

export function isCompleteReplyConfig(config: unknown): config is EonConfig {
  return Boolean(
    config && typeof config === "object" && replyConfigRuntimeModes.has(config as EonConfig),
  );
}

export function usesFullReplyRuntime(config: unknown): boolean {
  if (!config || typeof config !== "object") {
    return false;
  }
  const mode = replyConfigRuntimeModes.get(config as EonConfig);
  return mode === "full";
}
