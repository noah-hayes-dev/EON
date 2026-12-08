import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";
import { normalizeAgentId } from "@openclaw/normalization-core/agent-id";
import { isDeletedAgentDatabasePath } from "../infra/agent-database-readers.js";
import { assertEngineStoreExecutionAllowed } from "../infra/database-engine/admission-scope.js";
import { observeConnection } from "../infra/database-engine/observation.js";
import { enableNodeSqliteKyselyStatementCache } from "../infra/kysely-sync-cache-state.js";
import { openNodeSqliteDatabase, resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { sqlitePrimaryResultCode } from "../infra/sqlite-error-diagnostics.js";
import {
  admitSqliteSchema,
  getAdmittedSqliteSchemaFacts,
  runSqliteReadOperationSync,
} from "../infra/sqlite-schema-facts.js";
import { SqliteSchemaMismatchError } from "../infra/sqlite-schema-issues.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { runSqliteReadSnapshotSync } from "../infra/sqlite-transaction.js";
import { resolveAgentCreationClaimAgentId } from "./agent-creation-claim.js";
import { prepareAgentDeletionJournalStatus } from "./agent-deletion-journal-status.js";
import { isArtifactPreservingStateRead } from "./artifact-preserving-state-reads.js";
import { loadEonAgentCanonicalValidationReceipt } from "./eon-agent-canonical-validation-receipt.js";
import { assertCanonicalSessionValidationSchema } from "./eon-agent-canonical-validation-schema.js";
import { hasPendingAgentStartupColumns } from "./eon-agent-db-additive-columns.js";
import type { EonAgentDatabaseOptions } from "./eon-agent-db-contract.js";
import { agentEngineInput, openAgentEngineStore } from "./eon-agent-db-engine.js";
import { registerEonAgentDatabaseIdentity } from "./eon-agent-db-identity.js";
import {
  classifyEonAgentDatabaseReadError,
  recordEonAgentDatabaseReadOpenFailure,
} from "./eon-agent-db-read-error.js";
import { registerEonAgentDatabaseSyncResource } from "./eon-agent-db-resources.js";
import {
  assertCanonicalAgentPersistenceVersion,
  assertExistingAgentSchemaOwner,
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./eon-agent-db-schema-read.js";
import { revalidateAgentDatabaseTerminalOpen } from "./eon-agent-db-terminal.js";
import {
  adoptEonAgentDatabaseSchema,
  hasEonAgentCanonicalValidation,
} from "./eon-agent-db-validation-cache.js";
import {
  isIncognitoEonAgentSqlitePath,
  resolveEonAgentSqlitePath,
} from "./eon-agent-db.paths.js";
import { readEonDatabaseQuarantineFailure } from "./eon-quarantine-store.js";
import { OPENCLAW_SQLITE_BUSY_TIMEOUT_MS } from "./eon-state-db-contract.js";
import { resolveEonStateSqlitePath } from "./eon-state-db.paths.js";

export type EonAgentReadOnlyDatabase = {
  agentId: string;
  db: EngineConnection;
  path: string;
};

export type EonAgentReadOnlyDatabaseHandle = EonAgentReadOnlyDatabase & {
  close: () => void;
};

export type EonAgentDatabaseReadOnlyOpenResult =
  | { found: true; database: EonAgentReadOnlyDatabaseHandle }
  | { found: false; reason: "database-missing" | "schema-missing" };

export type EonAgentDatabaseReadOnlyResult<T> =
  | { found: true; value: T }
  | { found: false; reason: "database-missing" | "schema-missing" };

export function readEonAgentDatabase<T>(
  database: EonAgentReadOnlyDatabase,
  operation: (database: EonAgentReadOnlyDatabase) => T,
): { found: true; value: T } | { found: false; reason: "schema-missing" } {
  try {
    return runSqliteReadOperationSync(database.db, () => {
      // DDL revokes schema admission independently of the retained physical handle.
      // These assertions reuse admitted facts until that schema lifetime changes.
      return hasAdmittedAgentReadOnlySchema(database)
        ? ({ found: true, value: operation(database) } as const)
        : ({ found: false, reason: "schema-missing" } as const);
    });
  } catch (error) {
    throw sqlitePrimaryResultCode(error) === 1
      ? classifyEonAgentDatabaseReadError(database.db, error)
      : error;
  }
}

function hasAdmittedAgentReadOnlySchema(database: EonAgentReadOnlyDatabase): boolean {
  const userVersion = assertSupportedAgentSchemaVersion(database.db, database.path);
  const schemaMeta = readExistingAgentSchemaMeta(database.db);
  assertCanonicalAgentPersistenceVersion(database.db, database.path, userVersion);
  if (!schemaMeta) {
    return false;
  }
  assertExistingAgentSchemaOwner(schemaMeta, database.agentId, database.path);
  assertCanonicalSessionValidationSchema(database.db);
  return true;
}

/** Recheck admission and consume retained rows in the same fresh synchronous scope. */
export function hasEonAgentReadOnlySchema(
  database: EonAgentReadOnlyDatabase,
  onAdmitted?: () => void,
): boolean {
  return runSqliteReadOperationSync(database.db, () => {
    if (!hasAdmittedAgentReadOnlySchema(database)) {
      return false;
    }
    onAdmitted?.();
    return true;
  });
}

/** Admit ownership and consume its rows in the same freshly pinned snapshot. */
export function readEonAgentDatabaseSnapshot<T>(
  database: EonAgentReadOnlyDatabase,
  operation: (database: EonAgentReadOnlyDatabase) => T,
): EonAgentDatabaseReadOnlyResult<T> {
  let result!: EonAgentDatabaseReadOnlyResult<T>;
  runSqliteReadSnapshotSync(database.db, () => {
    result = readEonAgentDatabase(database, operation);
    // Keep the kernel value unwrapped so the transaction owner still rejects Promises.
    return result.found ? result.value : undefined;
  });
  return result;
}

/** Fresh-only callers do not need the writable runtime's process-held connection cache. */
export function withFreshEonAgentDatabaseReadOnly<T>(
  operation: (database: EonAgentReadOnlyDatabase) => T,
  options: EonAgentDatabaseOptions,
  behavior: { allowExtension?: boolean; snapshot?: boolean } = {},
): EonAgentDatabaseReadOnlyResult<T> {
  const opened = openEonAgentDatabaseReadOnly(options, behavior);
  if (!opened.found) {
    return opened;
  }
  try {
    return behavior.snapshot
      ? readEonAgentDatabaseSnapshot(opened.database, operation)
      : readEonAgentDatabase(opened.database, operation);
  } finally {
    opened.database.close();
  }
}

/** Open one existing agent database without creating, registering, migrating, or adopting it. */
export function openEonAgentDatabaseReadOnly(
  options: EonAgentDatabaseOptions,
  behavior: { allowExtension?: boolean; lifecycle?: "agent" } = {},
): EonAgentDatabaseReadOnlyOpenResult {
  const engineInput = agentEngineInput();
  if (engineInput) {
    assertEngineStoreExecutionAllowed();
  }
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveEonAgentSqlitePath({ ...options, agentId });
  if (isIncognitoEonAgentSqlitePath(pathname, { agentId, env: options.env })) {
    return { found: false, reason: "database-missing" };
  }
  if (isDeletedAgentDatabasePath(pathname)) {
    const statePath = resolveEonStateSqlitePath(options.env ?? process.env);
    const creationAgentId = resolveAgentCreationClaimAgentId(agentId, statePath);
    if (
      !creationAgentId ||
      !isDeletedAgentDatabasePath(pathname, creationAgentId) ||
      prepareAgentDeletionJournalStatus(statePath, agentId)() !== "complete"
    ) {
      return { found: false, reason: "database-missing" };
    }
  }
  if (!fs.existsSync(pathname)) {
    return { found: false, reason: "database-missing" };
  }
  // Verified-corrupt generations stay quarantined for reads as well as writes:
  // the process terminal latch and the persisted generation-aware quarantine
  // row must both clear before any fresh read-only physical open proceeds.
  revalidateAgentDatabaseTerminalOpen(pathname);
  const persistedQuarantine = readEonDatabaseQuarantineFailure("agent", pathname, {
    env: options.env,
  });
  if (persistedQuarantine) {
    recordEonAgentDatabaseReadOpenFailure(persistedQuarantine);
    throw persistedQuarantine;
  }
  // Lock policy belongs to the open: node:sqlite has no busy handler until one
  // is set, so a later PRAGMA leaves every earlier statement unprotected.
  let db: DatabaseSync;
  try {
    db = engineInput
      ? openNodeSqliteDatabase(resolveExistingSqliteFileUri(pathname), {
          timeout: OPENCLAW_SQLITE_BUSY_TIMEOUT_MS,
        })
      : openSqliteReadOnlyDatabase(pathname, {
          timeout: OPENCLAW_SQLITE_BUSY_TIMEOUT_MS,
          ...(behavior.allowExtension ? { allowExtension: true } : {}),
        });
  } catch (error) {
    recordEonAgentDatabaseReadOpenFailure(error);
    throw error;
  }
  let closed = false;
  let selected: EngineConnection = db;
  let unregister: (() => void) | undefined;
  const close = () => {
    if (closed) {
      return;
    }
    if (selected !== db && selected.isOpen) {
      selected.close();
    }
    if (db.isOpen) {
      db.close();
    }
    closed = true;
    unregister?.();
    unregister = undefined;
  };
  try {
    let database: EonAgentReadOnlyDatabaseHandle;
    if (engineInput) {
      selected = openAgentEngineStore(
        db,
        agentId,
        pathname,
        true,
        (connection, error) => {
          selected = connection;
          throw error;
        },
        true,
      );
      registerEonAgentDatabaseIdentity(selected);
      database = { agentId, db: selected, path: pathname, close };
    } else {
      observeConnection(db);
      enableNodeSqliteKyselyStatementCache(db);
      registerEonAgentDatabaseIdentity(db);
      const privatePath = isArtifactPreservingStateRead("agent", pathname)
        ? db.location()
        : undefined;
      database = { agentId, db, path: privatePath ?? pathname, close };
      // The physical owner already checked ownership and canonical definitions.
      const hasSchema =
        adoptEonAgentDatabaseSchema(database) ||
        runSqliteReadOperationSync(db, () => {
          admitSqliteSchema(db);
          if (!hasAdmittedAgentReadOnlySchema(database)) {
            return false;
          }
          const schema = getAdmittedSqliteSchemaFacts(database.db);
          if (schema && hasPendingAgentStartupColumns(schema.tableSql)) {
            throw new SqliteSchemaMismatchError(
              `EON agent database ${database.path} requires writable startup admission before session reads; restart the Gateway or run eon doctor --fix.`,
            );
          }
          return true;
        });
      if (!hasSchema) {
        close();
        return { found: false, reason: "schema-missing" };
      }
      // Worker admission loads file-bound proof before a read transaction prevents it.
      if (!isMainThread) {
        loadEonAgentCanonicalValidationReceipt(database);
        hasEonAgentCanonicalValidation(database);
      }
    }
    if (behavior.lifecycle === "agent") {
      unregister = registerEonAgentDatabaseSyncResource({
        agentId,
        path: pathname,
        revoke: close,
        close,
      });
    }
    return { found: true, database };
  } catch (error) {
    close();
    recordEonAgentDatabaseReadOpenFailure(error);
    throw error;
  }
}
