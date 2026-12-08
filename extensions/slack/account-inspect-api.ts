import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";
import { inspectSlackAccount } from "./src/account-inspect.js";

export function inspectSlackReadOnlyAccount(cfg: EonConfig, accountId?: string | null) {
  return inspectSlackAccount({ cfg, accountId });
}
