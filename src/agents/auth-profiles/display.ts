import type { EonConfig } from "../../config/types.eon.js";
import { resolveAuthProfileMetadata } from "./identity.js";
import type { AuthProfileStore } from "./types.js";

export function resolveAuthProfileDisplayLabel(params: {
  cfg?: EonConfig;
  store: AuthProfileStore;
  profileId: string;
}): string {
  const { displayName, email } = resolveAuthProfileMetadata(params);
  const label = displayName || email;
  return label ? `${params.profileId} (${label})` : params.profileId;
}

export function formatAuthProfileOAuthLabel(
  params: Parameters<typeof resolveAuthProfileDisplayLabel>[0],
): string {
  const { profileId } = params;
  return `${profileId}=OAuth${resolveAuthProfileDisplayLabel(params).slice(profileId.length)}`;
}
