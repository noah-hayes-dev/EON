import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

type SignalChannelConfig = Exclude<NonNullable<EonConfig["channels"]>["signal"], undefined>;

export type SignalAccountConfig = Omit<SignalChannelConfig, "accounts" | "defaultAccount">;

export type SignalTransportConfig = NonNullable<SignalChannelConfig["transport"]>;
