import type { EonConfig } from "../../../../src/config/types.eon.js";

export function withFixturePlugin(
  config: EonConfig,
  pluginDir: string,
  pluginId: string,
): EonConfig {
  return {
    ...config,
    plugins: {
      ...config.plugins,
      enabled: true,
      allow: [...new Set([...(config.plugins?.allow ?? []), pluginId])],
      load: {
        ...config.plugins?.load,
        paths: [...new Set([...(config.plugins?.load?.paths ?? []), pluginDir])],
      },
      entries: {
        ...config.plugins?.entries,
        [pluginId]: { enabled: true },
      },
    },
  };
}
