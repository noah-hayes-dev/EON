// Session-route ownership is static manifest metadata; no config fields are retired.
import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

type LegacyConfigRule = {
  path: string[];
  message: string;
  match: (value: unknown) => boolean;
};

export const legacyConfigRules: LegacyConfigRule[] = [];

export function normalizeCompatibilityConfig({ cfg }: { cfg: EonConfig }): {
  config: EonConfig;
  changes: string[];
} {
  return { config: cfg, changes: [] };
}
