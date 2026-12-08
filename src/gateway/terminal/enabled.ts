// HTTP/CSP paths need the setting without loading the terminal launch policy.
import type { EonConfig } from "../../config/types.eon.js";

export function isTerminalConfigEnabled(config: EonConfig | undefined): boolean {
  return config?.gateway?.terminal?.enabled !== false;
}
