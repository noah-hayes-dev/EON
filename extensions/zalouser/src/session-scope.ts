import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

export function resolveZalouserDmSessionScope(config: EonConfig) {
  const configured = config.session?.dmScope;
  return configured === "main" || !configured ? "per-channel-peer" : configured;
}
