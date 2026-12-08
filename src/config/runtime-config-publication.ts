import type { EonConfig } from "./types.eon.js";

/** The runtime config owner publishes identity facts before notifying consumers. */
export const runtimeConfigPublication: {
  current?: { config: EonConfig; revision: object };
} = {};
