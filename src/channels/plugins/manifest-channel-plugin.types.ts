import type { EonConfig } from "../../config/types.eon.js";
import type { ChannelConfigSchema } from "./types.config.js";

type ManifestChannelAccount = {
  accountId: string;
  name?: string;
  config: Record<string, unknown>;
};

/** Metadata adapters expose account inspection without loading channel runtime contracts. */
export type ManifestChannelPlugin = {
  id: string;
  meta: {
    id: string;
    label: string;
    selectionLabel: string;
    detailLabel?: string;
    systemImage?: string;
    docsPath: string;
    blurb: string;
    preferOver?: readonly string[];
  };
  capabilities: { chatTypes: ["direct"] };
  commands?: {
    nativeCommandsAutoEnabled?: boolean;
    nativeSkillsAutoEnabled?: boolean;
  };
  configSchema?: ChannelConfigSchema;
  config: {
    listAccountIds: (cfg: EonConfig) => string[];
    defaultAccountId: (cfg: EonConfig) => string;
    resolveAccount: (cfg: EonConfig, accountId?: string | null) => ManifestChannelAccount;
    isEnabled: (account: ManifestChannelAccount, cfg: EonConfig) => boolean;
    isConfigured: (account: ManifestChannelAccount, cfg: EonConfig) => boolean;
    hasConfiguredState: (params: { cfg: EonConfig; env?: NodeJS.ProcessEnv }) => boolean;
  };
};
