import type { EonConfig } from "../../config/types.eon.js";

export function fixedStoreOwnershipConfig(storePath: string, owned = true): EonConfig {
  return {
    session: { scope: "global", store: storePath },
    agents: {
      ownership: "explicit",
      ...(owned ? { defaults: { sessionStore: { agentId: "ops" } } } : {}),
      entries: { ops: {}, research: {} },
    },
  };
}
