import type { GatewayReloadMode } from "../config/types.gateway.js";
import type { EonConfig } from "../config/types.eon.js";

export function resolveGatewayReloadSettings(
  cfg: EonConfig,
  debounceMs = 300,
): { mode: GatewayReloadMode; debounceMs: number } {
  return { mode: cfg.gateway?.reload?.mode === "off" ? "off" : "hybrid", debounceMs };
}
