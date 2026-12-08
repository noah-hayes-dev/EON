import type { EngineConnection } from "../infra/sql-connection.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import {
  assertAgentCreationClaimAccess,
  assertAgentCreationClaimAliases,
} from "./agent-creation-claim.js";
import {
  AgentDatabaseAdmissionError,
  readAgentDatabaseAdmissionRefusal,
  readAgentDatabaseReadAdmissionRefusal,
} from "./agent-database-admission.js";
import {
  assertAgentDeletionCleanupAliases,
  assertAgentDeletionDatabaseCleanupAccess,
} from "./agent-deletion-cleanup.js";
import type {
  EonAgentDatabase,
  EonAgentDatabaseOptions,
} from "./eon-agent-db-contract.js";
import { findEonAgentDatabaseIdentity } from "./eon-agent-db-identity.js";
import {
  isSameEonAgentDatabasePath,
  resolveEonAgentSqlitePath,
} from "./eon-agent-db.paths.js";
import { observeEonDatabaseMaintenanceResource } from "./eon-state-maintenance-context.js";

// The writable lifecycle alone publishes handles/failures and installs or disposes timers.
// Readers share its pins and activity without importing opening, migration, or close machinery.
type AgentDatabaseBorrowers = {
  databases: Map<string, EonAgentDatabase>;
  borrowers: WeakMap<EngineConnection, Set<object>>;
  idleTimers: WeakMap<EngineConnection, Disposable & { refresh(): void }>;
  failures: Map<string, unknown>;
  refreshIdleTimer?: (database: EonAgentDatabase) => void;
};

export const agentDatabaseBorrowers = resolveGlobalSingleton<AgentDatabaseBorrowers>(
  Symbol.for("openclaw.agentDatabaseBorrowers"),
  () => ({
    databases: new Map<string, EonAgentDatabase>(),
    borrowers: new WeakMap<EngineConnection, Set<object>>(),
    idleTimers: new WeakMap<EngineConnection, Disposable & { refresh(): void }>(),
    failures: new Map<string, unknown>(),
  }),
);

const cache = agentDatabaseBorrowers;

export function retainAgentDatabase(db: EngineConnection): () => void {
  observeEonDatabaseMaintenanceResource(db);
  const borrowers = cache.borrowers.get(db) ?? new Set<object>();
  const borrower = {};
  borrowers.add(borrower);
  cache.borrowers.set(db, borrowers);
  return () => {
    if (borrowers.delete(borrower) && borrowers.size === 0) {
      cache.idleTimers.get(db)?.refresh();
    }
  };
}

/** Return the matching live cache entry without materializing a database. */
export function getEonAgentDatabaseIfOpen(
  options: EonAgentDatabaseOptions,
): EonAgentDatabase | undefined {
  const agentId = normalizeAgentId(options.agentId);
  // Early readers must open a read-only handle, never borrow the preparing writer.
  const refusal = readAgentDatabaseAdmissionRefusal(agentId, options);
  if (refusal) {
    if (readAgentDatabaseReadAdmissionRefusal(agentId, options)) {
      throw new AgentDatabaseAdmissionError(refusal);
    }
    return undefined;
  }
  const pathname = resolveEonAgentSqlitePath({ ...options, agentId });
  const database = cache.databases.get(pathname);
  if (!database?.db.isOpen) {
    assertAgentDeletionCleanupAliases(options, isSameEonAgentDatabasePath);
    assertAgentCreationClaimAliases(options);
    return undefined;
  }
  if (cache.failures.has(pathname)) {
    throw cache.failures.get(pathname);
  }
  if (database.agentId !== agentId) {
    throw new Error(
      `EON agent database ${pathname} is already open for agent ${database.agentId}; requested agent ${agentId}.`,
    );
  }
  assertAgentDeletionDatabaseCleanupAccess(database, options);
  assertAgentCreationClaimAccess(database, options);
  observeEonDatabaseMaintenanceResource(database.db);
  cache.refreshIdleTimer?.(database);
  return database;
}

/** Commit receipts invalidate every current handle of the captured physical database. */
export function invalidateEonAgentWritableProjections(
  databaseIdentity: string,
  invalidate: (database: EngineConnection) => void,
): void {
  for (const database of cache.databases.values()) {
    if (findEonAgentDatabaseIdentity(database)?.identity === databaseIdentity) {
      invalidate(database.db);
    }
  }
}
