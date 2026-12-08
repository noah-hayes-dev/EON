import { getEonDatabaseMaintenanceScope } from "./eon-state-db-async-lifecycle.js";
import {
  executeExistingEonStateRead,
  getActiveEonStateDatabaseReadSnapshot,
} from "./eon-state-db-readonly.js";
import { getExistingEonStateSchemaPath } from "./eon-state-db-schema-policy.js";
import type { EonStateDatabaseOptions } from "./eon-state-db.js";

const pendingReads = new Map<
  string,
  ReturnType<typeof executeExistingEonStateRead<{ type: "userProfiles.catalog" }>>
>();

/** Share only hydration; catalog consumers keep independent admission, authority, and leases. */
export function readUserProfileCatalogSnapshot(
  options: EonStateDatabaseOptions,
  revision: { identityKey: string; profileRevision: number; bindingRevision: number },
) {
  const key =
    options.env ||
    options.database ||
    getEonDatabaseMaintenanceScope() ||
    getExistingEonStateSchemaPath() ||
    getActiveEonStateDatabaseReadSnapshot(options)
      ? undefined
      : JSON.stringify([revision.identityKey, revision.profileRevision, revision.bindingRevision]);
  let pending = key && pendingReads.get(key);
  if (!pending) {
    pending = executeExistingEonStateRead(
      options,
      { type: "userProfiles.catalog" },
      { current: true },
    ).finally(() => {
      if (key) {
        pendingReads.delete(key);
      }
    });
    if (key) {
      pendingReads.set(key, pending);
    }
  }
  return pending;
}
