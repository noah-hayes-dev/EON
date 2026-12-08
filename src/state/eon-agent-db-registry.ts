import { statSync } from "node:fs";
import path from "node:path";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { resolveIdentityPathViaExistingAncestorSync } from "../infra/path-existence.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { stageSqliteTransactionState } from "../infra/sqlite-post-commit.js";
import {
  assertAgentDeletionPathFence,
  prepareAgentDeletionPathFence,
} from "./agent-deletion-journal.js";
import {
  OPENCLAW_AGENT_SCHEMA_VERSION,
  type EonAgentDatabaseRegistrationObserver,
} from "./eon-agent-db-contract.js";
import {
  emitEonAgentDatabaseRegistryChange,
  recordEonAgentDatabaseRegistryMutation,
} from "./eon-agent-db-registry-listing.js";
import {
  adoptEonAgentDatabaseSchema,
  invalidateEonAgentDatabaseValidation,
  invalidateEonAgentDatabaseValidationsForAgent,
  setEonAgentDatabaseValidation,
} from "./eon-agent-db-validation-cache.js";
import {
  isPersistentEonAgentDatabasePath,
  isSameEonAgentDatabasePath,
} from "./eon-agent-db.paths.js";
import { requireEonStateDatabaseIdentity } from "./eon-state-db-cache.js";
import type { EonStateDatabase } from "./eon-state-db-contract.js";
import type { DB as EonStateKyselyDatabase } from "./eon-state-db.generated.js";
import { runEonStateWriteTransaction } from "./eon-state-db.js";
import {
  resolveEonAgentDatabaseStoredPath,
  resolveEonRegisteredAgentDatabasePath,
} from "./eon-state-db.paths.js";

export {
  inspectEonRegisteredAgentDatabases,
  listEonRegisteredAgentDatabases,
  readEonAgentDatabaseRegistryToken,
} from "./eon-agent-db-registry-listing.js";

type EonAgentRegistryDatabase = Pick<EonStateKyselyDatabase, "agent_databases">;

function resolveRegisteredAgentDatabaseStoredPath(
  database: EonStateDatabase,
  params: { agentId: string; path: string },
): string {
  const storedPath = resolveEonAgentDatabaseStoredPath(database.path, params.path);
  if (params.path !== resolveIdentityPathViaExistingAncestorSync(params.path)) {
    return storedPath;
  }
  const db = getNodeSqliteKysely<EonAgentRegistryDatabase>(database.db);
  const { rows } = executeSqliteQuerySync(
    database.db,
    db.selectFrom("agent_databases").select("path").where("agent_id", "=", params.agentId),
  );
  // A canonical native open must update the existing configured locator, including external aliases.
  return rows.some((row) => row.path === storedPath)
    ? storedPath
    : (rows.find((row) =>
        isSameEonAgentDatabasePath(
          resolveEonRegisteredAgentDatabasePath(database.path, row.path),
          params.path,
        ),
      )?.path ?? storedPath);
}

export function registerEonAgentDatabase(
  params: {
    agentId: string;
    path: string;
    env?: NodeJS.ProcessEnv;
    schemaVersion?: number;
    /** Supplied only by the opener after integrity and canonical schema admission. */
    admittedDb?: EngineConnection;
  },
  observer?: EonAgentDatabaseRegistrationObserver,
): void {
  if (!isPersistentEonAgentDatabasePath(params.path, params.env)) {
    if (params.admittedDb) {
      setEonAgentDatabaseValidation({ ...params, db: params.admittedDb });
    }
    return;
  }
  const deletionFence = prepareAgentDeletionPathFence(
    { agentId: params.agentId, path: params.path },
    { env: params.env },
  );
  let sizeBytes: number | null = null;
  try {
    sizeBytes = statSync(params.path).size;
  } catch {
    sizeBytes = null;
  }
  const lastSeenAt = Date.now();
  observer?.starting?.();
  runEonStateWriteTransaction(
    (database) => {
      assertAgentDeletionPathFence(database, deletionFence);
      const storedPath = resolveRegisteredAgentDatabaseStoredPath(database, params);
      const db = getNodeSqliteKysely<EonAgentRegistryDatabase>(database.db);
      executeSqliteQuerySync(
        database.db,
        db
          .insertInto("agent_databases")
          .values({
            agent_id: params.agentId,
            path: storedPath,
            schema_version: params.schemaVersion ?? OPENCLAW_AGENT_SCHEMA_VERSION,
            last_seen_at: lastSeenAt,
            size_bytes: sizeBytes,
          })
          .onConflict((conflict) =>
            conflict.columns(["agent_id", "path"]).doUpdateSet({
              schema_version: params.schemaVersion ?? OPENCLAW_AGENT_SCHEMA_VERSION,
              last_seen_at: lastSeenAt,
              size_bytes: sizeBytes,
            }),
          ),
      );
      recordEonAgentDatabaseRegistryMutation(database, "upsert", [params]);
      const onCommitted = observer?.committed;
      if (onCommitted) {
        const receipt = Object.freeze({
          agentId: params.agentId,
          agentPath: params.path,
          stateDatabasePath: database.path,
          stateDatabaseIdentity: requireEonStateDatabaseIdentity(database).key,
        });
        // Record the native fact before fallible observers; the recorder never performs work.
        if (
          !stageSqliteTransactionState(database.db, {
            stage() {},
            rollback() {},
            commit: () => onCommitted(receipt),
          })
        ) {
          throw new Error(
            "Agent registration requires its canonical transaction publication scope",
          );
        }
      }
      emitEonAgentDatabaseRegistryChange(params.agentId, database.db);
    },
    { env: params.env, initializationAgentPaths: [params.path] },
  );
  if (params.admittedDb) {
    const database = { ...params, db: params.admittedDb };
    if (!adoptEonAgentDatabaseSchema(database)) {
      setEonAgentDatabaseValidation(database);
    }
  } else {
    invalidateEonAgentDatabaseValidation(
      params.path,
      "registration without an admitted connection",
    );
  }
}

export function unregisterEonAgentDatabase(params: {
  agentId: string;
  path: string;
  env?: NodeJS.ProcessEnv;
}): void {
  runEonStateWriteTransaction(
    (database) => {
      const storedPath = resolveRegisteredAgentDatabaseStoredPath(database, params);
      const matchingPaths = [...new Set([storedPath, params.path, path.resolve(params.path)])];
      const db = getNodeSqliteKysely<EonAgentRegistryDatabase>(database.db);
      executeSqliteQuerySync(
        database.db,
        db
          .deleteFrom("agent_databases")
          .where("agent_id", "=", params.agentId)
          .where("path", "in", matchingPaths),
      );
      recordEonAgentDatabaseRegistryMutation(database, "remove", [params]);
      emitEonAgentDatabaseRegistryChange(params.agentId, database.db);
    },
    { env: params.env, initializationAgentPaths: [params.path] },
  );
  invalidateEonAgentDatabaseValidation(params.path, "agent database unregistration");
}

/** Remove every durable database registration owned by a deleted agent. */
export function unregisterEonAgentDatabases(params: {
  agentId: string;
  env?: NodeJS.ProcessEnv;
  database?: EonStateDatabase;
}): void {
  const options = {
    env: params.env,
    ...(params.database ? { database: params.database, path: params.database.path } : {}),
  };
  const removedPaths = runEonStateWriteTransaction((database) => {
    const db = getNodeSqliteKysely<EonAgentRegistryDatabase>(database.db);
    const removed = executeSqliteQuerySync(
      database.db,
      db.deleteFrom("agent_databases").where("agent_id", "=", params.agentId).returning("path"),
    );
    recordEonAgentDatabaseRegistryMutation(
      database,
      "remove",
      removed.rows.map((row) => ({
        agentId: params.agentId,
        path: resolveEonRegisteredAgentDatabasePath(database.path, row.path),
      })),
    );
    emitEonAgentDatabaseRegistryChange(params.agentId, database.db);
    return removed.rows.map((row) =>
      resolveEonRegisteredAgentDatabasePath(database.path, row.path),
    );
  }, options);
  invalidateEonAgentDatabaseValidationsForAgent(params.agentId, removedPaths);
}
