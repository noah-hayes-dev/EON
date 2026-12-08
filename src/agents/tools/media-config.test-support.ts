import { setRuntimeConfigSnapshot } from "../../config/runtime-snapshot.js";
import type { EonConfig } from "../../config/types.eon.js";

export function configWithDefaults(
  defaults: NonNullable<NonNullable<EonConfig["agents"]>["defaults"]>,
): EonConfig {
  const config = { agents: { defaults } };
  setRuntimeConfigSnapshot(config, config);
  return config;
}
