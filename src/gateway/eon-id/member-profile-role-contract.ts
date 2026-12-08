import type { EonIdProfileRoleAssignment } from "../../state/user-profile-eon-id.types.js";
import type { UserProfileRoleChange } from "../../state/user-profile-writes.js";

export type PreparedMemberRole = {
  assignment: EonIdProfileRoleAssignment;
  assertCurrent: () => void;
  onRoleCommitted: (change: UserProfileRoleChange) => void;
  settle: (recoveredCommit?: boolean) => Promise<void>;
};
