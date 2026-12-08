import type { EonConfig } from "./runtime-api.js";
import { inspectTelegramAccount } from "./src/account-inspect.js";

export function inspectTelegramReadOnlyAccount(cfg: EonConfig, accountId?: string | null) {
  return inspectTelegramAccount({ cfg, accountId });
}
