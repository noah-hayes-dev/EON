import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

export type WhatsAppAccountConfig = NonNullable<
  NonNullable<NonNullable<EonConfig["channels"]>["whatsapp"]>["accounts"]
>[string];
