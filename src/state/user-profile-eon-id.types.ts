// Dotted providers cannot collide with Tailscale's email-ish, non-domain provider suffixes.
export const eonIdProfileProvider = "openclaw.id";

/** An already prepared role assignment committed with its membership record. */
export type EonIdProfileRoleAssignment = {
  accountId: string;
  profileId: string;
  role: string;
  onlyIfUnassigned: boolean;
};

/** Marks an unlinked profile created for an invitee; its subject is the profile's own ID. */
export const eonIdInvitePlaceholderProvider = "openclaw.id.invite";

/** Authenticated OCID account key plus optional, non-authorizing display metadata. */
export type EonIdUserProfileInput = {
  accountId: string;
  name?: string | null;
  email?: string | null;
};

/** Canonical profile references and presentation fields; never membership or role proof. */
export type EonIdUserProfiles = Record<
  string,
  { id: string; displayName: string | null; email: string | null }
>;

/** Provider-scoped display data, not a verified-email or authorization binding. */
export type EonIdProfileDisplayMetadata = {
  kind: "openclaw-id-display";
  email: string | null;
};
