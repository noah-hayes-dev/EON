import { createDeferredCore } from "../../shared/deferred.js";
import { assertAgentDatabaseAdmitted } from "../../state/agent-database-admission.js";
import { retainAgentDatabase } from "../../state/eon-agent-db-borrower.js";
import { isEonAgentDatabasePathCurrent } from "../../state/eon-agent-db-identity.js";
import { agentDatabaseLifecycle } from "../../state/eon-agent-db-lifecycle.js";
import { registerEonAgentDatabaseAsyncResource } from "../../state/eon-agent-db-resources.js";
import type { EonAgentDatabase } from "../../state/eon-agent-db.js";
import { getEonDatabaseMaintenanceScope } from "../../state/eon-state-db-async-lifecycle.js";
import {
  captureEonStateDatabaseReadAdmission,
  registerEonStateDatabaseAsyncResource,
} from "../../state/eon-state-db-cache.js";
import { resolveEonStateSqlitePath } from "../../state/eon-state-db.paths.js";
import type { SessionEntryCommitContext } from "./session-accessor.types.js";

/** Native-only scopes retain their original handle, not a pathname reopened after commit. */
export async function withNativeSessionCommitContext<T>(
  database: EonAgentDatabase,
  env: NodeJS.ProcessEnv,
  commit: (source?: SessionEntryCommitContext) => T,
  afterCommitted?: (context: SessionEntryCommitContext) => Promise<void>,
): Promise<T> {
  if (!afterCommitted) {
    return commit();
  }
  if (database.db.isTransaction) {
    throw new Error("Session commit follow-up requires an outer transaction");
  }
  const capturedEnv = Object.freeze({ ...env });
  const state = captureEonStateDatabaseReadAdmission(
    resolveEonStateSqlitePath(capturedEnv),
  );
  const maintenance = getEonDatabaseMaintenanceScope();
  const completion = createDeferredCore();
  let active = true;
  const revoke = () => {
    active = false;
  };
  const context: SessionEntryCommitContext = {
    env: capturedEnv,
    assertCurrent() {
      if (
        !active ||
        agentDatabaseLifecycle.databases.get(database.path) !== database ||
        !isEonAgentDatabasePathCurrent(database)
      ) {
        throw new Error("Session commit owner is no longer current");
      }
      if (agentDatabaseLifecycle.failures.has(database.path)) {
        throw agentDatabaseLifecycle.failures.get(database.path);
      }
      state.assertCurrent();
      maintenance?.assertAdmission();
      assertAgentDatabaseAdmitted(database.agentId, { env: capturedEnv });
    },
  };
  context.assertCurrent();
  const release = retainAgentDatabase(database.db);
  let unregisterAgent: (() => void) | undefined;
  let unregisterState: (() => void) | undefined;
  try {
    unregisterAgent = registerEonAgentDatabaseAsyncResource({
      agentId: database.agentId,
      path: database.path,
      revoke,
      close: () => completion.promise,
    });
    unregisterState = registerEonStateDatabaseAsyncResource({
      admission: state,
      close: async () => {
        revoke();
        await completion.promise;
      },
    });
    const result = commit(context);
    await afterCommitted(context);
    return result;
  } finally {
    revoke();
    release();
    completion.resolve();
    unregisterAgent?.();
    unregisterState?.();
  }
}
