import { normalizeOptionalString } from "@openclaw/normalization-core/string-coerce";
import type { EonConfig } from "../../config/types.eon.js";
import type { AuthProfileStore } from "./types.js";

export function buildAuthProfileId(params: {
  providerId: string;
  profileName?: string | null;
  profilePrefix?: string;
}): string {
  const profilePrefix = normalizeOptionalString(params.profilePrefix) ?? params.providerId;
  const profileName = normalizeOptionalString(params.profileName) ?? "default";
  return `${profilePrefix}:${profileName}`;
}

export function resolveAuthProfileMetadata(params: {
  cfg?: EonConfig;
  store?: AuthProfileStore;
  profileId: string;
}): { displayName?: string; email?: string } {
  const configured = params.cfg?.auth?.profiles?.[params.profileId];
  const stored = params.store?.profiles[params.profileId];
  // Display labels can be configured without mutating stored credentials.
  return {
    displayName:
      normalizeOptionalString(configured?.displayName) ??
      normalizeOptionalString(stored?.displayName),
    email: normalizeOptionalString(configured?.email) ?? normalizeOptionalString(stored?.email),
  };
}
