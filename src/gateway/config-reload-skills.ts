import type { EonConfig } from "../config/types.eon.js";
import { getProcessGatewayPluginMetadataSnapshot } from "../plugins/current-plugin-metadata-state.js";

export async function refreshConfigReloadSkills(config: EonConfig): Promise<void> {
  const { refreshSkillsDiscovery } = await import("../skills/runtime/refresh.js");
  await refreshSkillsDiscovery({
    config,
    reason: "config-change",
    pluginMetadataSnapshot: getProcessGatewayPluginMetadataSnapshot(),
  });
}
