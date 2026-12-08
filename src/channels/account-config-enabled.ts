import { asOptionalRecord } from "@openclaw/normalization-core/record-coerce";
import type { EonConfig } from "../config/types.eon.js";
import { resolveChannelAccountEntry } from "../routing/account-lookup.js";

/** Reads an operator's explicit disable without resolving an operational account. */
export function isChannelAccountExplicitlyDisabled(params: {
  cfg: EonConfig;
  channel: string;
  accountId: string;
}): boolean {
  const channel = asOptionalRecord(params.cfg.channels?.[params.channel]);
  const account = asOptionalRecord(
    resolveChannelAccountEntry(
      asOptionalRecord(channel?.accounts),
      params.accountId,
      params.channel,
    ),
  );
  return channel?.enabled === false || account?.enabled === false;
}
