import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";
import {
  readRuntimeConfig as getRuntimeConfig,
  getRuntimeConfigSourceSnapshot,
} from "openclaw/plugin-sdk/runtime-config-snapshot";

export function loadBrowserConfigForRuntimeRefresh(): EonConfig {
  return getRuntimeConfigSourceSnapshot() ?? getRuntimeConfig();
}
