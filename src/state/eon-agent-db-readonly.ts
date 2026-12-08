import { registerNodeSqliteDisposeCallback } from "../infra/kysely-sync-cache-state.js";
import { sqlPublicationAnchor, type EngineConnection } from "../infra/sql-connection.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import {
  getEonAgentDatabaseIfOpen,
  retainAgentDatabase,
} from "./eon-agent-db-borrower.js";
import type {
  EonAgentDatabase,
  EonAgentDatabaseOptions,
} from "./eon-agent-db-contract.js";
import {
  createEonAgentDatabaseClaim,
  type EonAgentDatabaseClaim,
} from "./eon-agent-db-identity.js";
import {
  openEonAgentDatabaseReadOnly,
  readEonAgentDatabase,
  readEonAgentDatabaseSnapshot,
  withFreshEonAgentDatabaseReadOnly,
  type EonAgentDatabaseReadOnlyResult,
  type EonAgentReadOnlyDatabase,
} from "./eon-agent-db-readonly-open.js";
import {
  getMatchingEonAgentDatabaseReadOnlyScope,
  retainCachedEonAgentDatabaseReadOnly,
  withScopedEonAgentDatabaseReadOnly,
  type EonAgentDatabaseReadOnlyBehavior,
  EonAgentDatabaseReadOnlyScope,
} from "./eon-agent-db-readonly-scope.js";
import {
  isIncognitoEonAgentSqlitePath,
  resolveEonAgentSqlitePath,
} from "./eon-agent-db.paths.js";

const companions = resolveGlobalSingleton(
  Symbol.for("openclaw.agentDatabaseReadOnlyCompanions"),
  () => new WeakMap<EngineConnection, EonAgentDatabaseReadOnlyScope>(),
);

export {
  openEonAgentDatabaseReadOnly,
  type EonAgentReadOnlyDatabase,
} from "./eon-agent-db-readonly-open.js";

/**
 * Look up a process-held handle without adopting writer-side failures.
 *
 * Read-only reads are meant to survive a latched open failure or an ownership
 * mismatch that only the writable lifecycle cares about; those callers fall
 * back to a fresh connection, which reports the precise reason.
 */
function findOpenAgentDatabase(
  options: EonAgentDatabaseOptions,
): EonAgentDatabase | undefined {
  try {
    return getEonAgentDatabaseIfOpen(options);
  } catch {
    return undefined;
  }
}

/** Retain an existing store across awaits without materializing a writable database. */
export function retainEonAgentDatabaseReadOnly(
  options: EonAgentDatabaseOptions,
):
  | { found: true; database: EonAgentReadOnlyDatabase; claim: EonAgentDatabaseClaim }
  | { found: false; reason: "database-missing" | "schema-missing" } {
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveEonAgentSqlitePath({ ...options, agentId });
  if (isArtifactPreservingStateRead("agent", pathname)) {
    const inspected = openEonAgentDatabaseReadOnly(options);
    return inspected.found
      ? {
          found: true,
          database: inspected.database,
          claim: createEonAgentDatabaseClaim(inspected.database, inspected.database.close),
        }
      : inspected;
  }
  const scoped = getMatchingEonAgentDatabaseReadOnlyScope(agentId, pathname);
  if (scoped) {
    return scoped.retain({ ...options, agentId, path: pathname });
  }
  const opened = findOpenAgentDatabase(options);
  if (opened && !opened.db.isTransaction) {
    return {
      found: true,
      database: opened,
      claim: createEonAgentDatabaseClaim(opened, retainAgentDatabase(opened.db)),
    };
  }
  return retainCachedEonAgentDatabaseReadOnly({ ...options, agentId, path: pathname });
}

/** Read agent state without creating, registering, migrating, or joining its writable lifecycle. */
export function withEonAgentDatabaseReadOnly<T>(
  operation: (database: EonAgentReadOnlyDatabase) => T,
  options: EonAgentDatabaseOptions,
  behavior: EonAgentDatabaseReadOnlyBehavior = {},
): EonAgentDatabaseReadOnlyResult<T> {
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveEonAgentSqlitePath({ ...options, agentId });
  if (isArtifactPreservingStateRead("agent", pathname)) {
    return withFreshEonAgentDatabaseReadOnly(operation, options, behavior);
  }
  if (isIncognitoEonAgentSqlitePath(pathname, { agentId, env: options.env })) {
    return { found: false, reason: "database-missing" };
  }
  if (!behavior.allowExtension) {
    const scoped = getMatchingEonAgentDatabaseReadOnlyScope(agentId, pathname);
    if (scoped) {
      return scoped.read(operation, { ...options, agentId, path: pathname }, behavior);
    }
  }
  // Borrow only outside a transaction so readers see committed rows.
  // The writer owns reused handles; this call closes only fresh connections.
  const processOpened = behavior.allowExtension
    ? undefined
    : findOpenAgentDatabase({ ...options, agentId });
  if (processOpened?.db.isTransaction) {
    /** Keep committed reads separate from the writer using the ordinary reader lifecycle. */
    const companionOptions = { ...options, agentId };
    let scope = companions.get(processOpened.db);
    if (!scope) {
      scope = new EonAgentDatabaseReadOnlyScope(true);
      const owned = scope;
      registerNodeSqliteDisposeCallback(sqlPublicationAnchor(processOpened.db), () =>
        owned.close(),
      );
      companions.set(processOpened.db, scope);
    }
    const owned = scope;
    return owned.run({ agentId: processOpened.agentId, path: processOpened.path }, () =>
      owned.read(operation, companionOptions, behavior),
    );
  }
  if (!processOpened) {
    return withScopedEonAgentDatabaseReadOnly(
      operation,
      { ...options, agentId, path: pathname },
      behavior,
    );
  }
  if (behavior.snapshot) {
    return readEonAgentDatabaseSnapshot(processOpened, operation);
  }
  // The migration owner publishes changes to the handle's shared schema admission.
  return runSqliteReadOperationSync(processOpened.db, () =>
    readEonAgentDatabase(processOpened, operation),
  );
}
