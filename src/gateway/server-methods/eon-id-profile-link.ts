// The profile-link rule for a device sign-in on a personal connection (eonId.account
// device_poll and link_held, and the remote access commit in eon-id.ts).
import { normalizeProfileEmail } from "../../state/user-profile-email.kernel.js";
import { classifyTailscaleLogin } from "../../state/user-profiles-tailscale-login.js";
import type { EonIdAccount } from "../eon-id/claw-store.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

// The email this connection's own sign-in verified: a Tailscale login or trusted-proxy user
// that is an email address. Provider logins (`user@github`) and other user names have none.
function connectionVerifiedEmail(client: GatewayRequestHandlerOptions["client"]) {
  const login = client?.authenticatedUserId;
  if (!login || client.authenticatedUserIsTailscaleProvider) {
    return undefined;
  }
  const classified = classifyTailscaleLogin(login);
  return classified.kind === "email" ? normalizeProfileEmail(classified.email) : undefined;
}

// Whether the issuer verified the account's email and it is this connection's own email.
function matchesConnectionEmail(
  client: GatewayRequestHandlerOptions["client"],
  account: EonIdAccount,
) {
  const own = connectionVerifiedEmail(client);
  return Boolean(
    own &&
    account.emailVerified === true &&
    account.email?.trim() &&
    normalizeProfileEmail(account.email) === own,
  );
}

// A device-code approval (RFC 8628) does not show who approved it. A device sign-in reports an
// existing link, and creates a profile's first link only when the issuer verified the account's
// email and it equals this connection's own verified email. Otherwise an owner-approved
// invitation makes the first link. Stored email aliases never count.
export async function resolveVerifiedProfileLink(
  opts: GatewayRequestHandlerOptions,
  profileId: string,
  account: EonIdAccount,
  assertCurrent: () => void,
) {
  const { readEonIdLinkedProfile, readEonIdLinksOfProfile } =
    await import("../../state/user-profile-eon-id.js");
  const binding = await readEonIdLinkedProfile(account.sub);
  if (binding) {
    return binding.profileId === profileId ? "linked" : "linked_elsewhere";
  }
  // A profile that already holds another account needs an unlink, not an invitation.
  if ((await readEonIdLinksOfProfile(profileId)).length > 0) {
    return "profile_linked";
  }
  if (!matchesConnectionEmail(opts.client, account)) {
    return "link_approval_required";
  }
  const { linkCanonicalEonIdUserProfile } =
    await import("../../state/user-profile-eon-id.js");
  const linked = await linkCanonicalEonIdUserProfile(
    { profileId, accountId: account.sub, email: account.email },
    { assertCurrent },
  );
  return linked.ok ? "linked" : linked.code;
}
