import { readDatabasePathIdentitySync } from "../../infra/sqlite-worker-identity.js";
import { openEonStateDatabase } from "../../state/eon-state-db.js";
import { captureEonStateWorkerContext } from "../../state/eon-state-worker-context.js";
import { captureAuthProfileCredentialAuthority } from "../../state/user-model-account-authority.js";
import { loadPersistedAuthProfileStore } from "./persisted.js";
import { captureAuthProfileStorePersistenceSnapshot } from "./store.js";

export function retainPersistedCredential(agentDir: string, selectedProfileId: string) {
  const shared = openEonStateDatabase();
  const { databasePath } = captureAuthProfileStorePersistenceSnapshot(agentDir).owner;
  const source = readDatabasePathIdentitySync(databasePath);
  const authority = captureAuthProfileCredentialAuthority(
    captureEonStateWorkerContext({ path: shared.path }),
    { databasePath, identity: `${source.key}:${source.birthtime ?? ""}` },
    selectedProfileId,
  );
  authority.observe(loadPersistedAuthProfileStore(agentDir)?.profiles[selectedProfileId]);
  return authority;
}
