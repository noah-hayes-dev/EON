import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";
import { inspectDiscordAccount } from "./src/account-inspect.js";

export function inspectDiscordReadOnlyAccount(cfg: EonConfig, accountId?: string | null) {
  return inspectDiscordAccount({ cfg, accountId });
}
