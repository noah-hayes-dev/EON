import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

export type IMessageAccountConfig = Omit<
  NonNullable<NonNullable<EonConfig["channels"]>["imessage"]>,
  "accounts" | "defaultAccount"
>;
