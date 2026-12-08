import { executeExistingEonStateRead } from "./eon-state-db-readonly.js";
import type { EonStateDatabaseOptions } from "./eon-state-db.js";
import type { EonIdUserProfiles } from "./user-profile-eon-id.types.js";

export {
  ensureCanonicalUserProfileForEonIdIdentity,
  linkCanonicalEonIdUserProfile,
  unlinkCanonicalEonIdUserProfile,
} from "./user-profile-writes.js";

/** Personal, unmerged profiles without an OCID identity; selection never grants access. */
export async function readEonIdInviteProfiles(
  options: Pick<EonStateDatabaseOptions, "path" | "env"> = {},
): Promise<Array<{ id: string; displayName: string | null }>> {
  const reply = await executeExistingEonStateRead(
    options,
    { type: "userProfiles.eonId.inviteCandidates", input: {} },
    { current: true },
  );
  return reply?.profiles ?? [];
}

/** Reads display metadata and canonical references only; callers retain all access decisions. */
export async function readEonIdUserProfiles(
  accountIds: readonly string[],
  options: Pick<EonStateDatabaseOptions, "path" | "env"> = {},
): Promise<EonIdUserProfiles> {
  if (!accountIds.length) {
    return {};
  }
  const reply = await executeExistingEonStateRead(
    options,
    { type: "userProfiles.eonId.read", input: { accountIds: [...accountIds] } },
    { current: true },
  );
  return reply?.profiles ?? {};
}

/** The profile an OCID account is linked to, or null; attribution only, never access. */
export async function readEonIdLinkedProfile(
  accountId: string,
  options: Pick<EonStateDatabaseOptions, "path" | "env"> = {},
): Promise<{ profileId: string; updatedAt: number } | null> {
  const reply = await executeExistingEonStateRead(
    options,
    { type: "userProfiles.eonId.linkedProfile", input: { accountId } },
    { current: true },
  );
  return reply?.profile ?? null;
}

/** The OCID accounts linked to a profile (several after a merge), oldest first. */
export async function readEonIdLinksOfProfile(
  profileId: string,
  options: Pick<EonStateDatabaseOptions, "path" | "env"> = {},
): Promise<Array<{ accountId: string; email: string | null }>> {
  const reply = await executeExistingEonStateRead(
    options,
    { type: "userProfiles.eonId.linksOf", input: { profileId } },
    { current: true },
  );
  return reply?.links ?? [];
}
