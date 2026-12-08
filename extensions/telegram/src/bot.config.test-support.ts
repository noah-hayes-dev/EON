import type { EonConfig } from "openclaw/plugin-sdk/config-contracts";

export type TelegramChannelConfig = NonNullable<NonNullable<EonConfig["channels"]>["telegram"]>;

export function makeTelegramConfig(
  telegram: TelegramChannelConfig,
  config: Omit<EonConfig, "channels"> = {},
): EonConfig {
  return {
    ...config,
    messages: {
      ...config.messages,
      inbound: { debounceMs: 0, ...config.messages?.inbound },
    },
    channels: { telegram },
  };
}

export function makeDirectTelegramConfig(
  storePath: string,
  telegramOverrides: TelegramChannelConfig = {},
): EonConfig {
  return makeTelegramConfig(
    { dmPolicy: "open", allowFrom: ["*"], ...telegramOverrides },
    { session: { store: storePath } },
  );
}
