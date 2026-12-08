import type { EonConfig } from "../config/types.eon.js";
import { isChannelStartupSuppressedByEnvironment } from "./server-sidecar-startup-mode.js";

export function resolveGatewayStartupSourceConfig(
  config: EonConfig,
  env: NodeJS.ProcessEnv,
): EonConfig {
  const skipChannels = isChannelStartupSuppressedByEnvironment(env);
  if (!skipChannels || !config.channels) {
    return config;
  }
  return {
    ...config,
    channels: undefined,
  };
}
