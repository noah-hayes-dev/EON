import { lstatSync, statSync } from "node:fs";
import path from "node:path";
import { requireNativeDatabaseFile } from "../infra/database-engine/physical-facts.js";
import { hasErrnoCode } from "../infra/errno.js";
import {
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
} from "../infra/kysely-sync.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { resolveSqliteDatabaseFilePaths } from "../infra/sqlite-files.js";
import {
  getAdmittedSqliteSchemaFacts,
  type SqliteSchemaFacts,
} from "../infra/sqlite-schema-facts.js";
import { normalizeAgentId } from "../routing/session-key.js";
import type { EonRegisteredAgentDatabase } from "./eon-agent-db-contract.js";
import { getStateRuntimeSchemaAdmission } from "./eon-state-db-admission.js";
import { tableExists } from "./eon-state-db-schema-helpers.js";
import {
  assertCanonicalAgentDatabasesPrimaryKey,
  detectEonStateDatabaseSchemaMigrationsFromDatabase,
  STATE_SCHEMA_MIGRATION_READ_TABLES,
} from "./eon-state-db-schema-repair.js";
import type { DB as EonStateKyselyDatabase } from "./eon-state-db.generated.js";
import { resolveEonRegisteredAgentDatabasePath } from "./eon-state-db.paths.js";

type EonAgentRegistryDatabase = Pick<EonStateKyselyDatabase, "agent_databases"> & {
  sqlite_master: { name: string; type: string };
};

// Admission owns schema revisions; current writers cannot reintroduce legacy migration rows.
const readableSchemas = new WeakSet<SqliteSchemaFacts>();

/** Missing registry files are unavailable when companions or an unreadable ancestor remain. */
export function hasUnavailableMissingSqlitePath(pathname: string): boolean {
  for (const candidate of resolveSqliteDatabaseFilePaths(pathname)) {
    try {
      lstatSync(candidate);
      return true;
    } catch (error) {
      if (!hasErrnoCode(error, "ENOENT")) {
        return true;
      }
    }
  }

  let ancestor = path.dirname(pathname);
  while (true) {
    try {
      const stat = lstatSync(ancestor);
      if (!stat.isSymbolicLink()) {
        return !stat.isDirectory();
      }
      try {
        return !statSync(ancestor).isDirectory();
      } catch {
        return true;
      }
    } catch (error) {
      if (!hasErrnoCode(error, "ENOENT")) {
        return true;
      }
    }
    const parent = path.dirname(ancestor);
    if (parent === ancestor) {
      return false;
    }
    ancestor = parent;
  }
}

/** Read durable registrations from an already opened live or captured database. */
export function readEonAgentDatabaseRegistryRows(
  database: EngineConnection,
  pathname: string,
) {
  const db = getNodeSqliteKysely<EonAgentRegistryDatabase>(database);
  const schema = getAdmittedSqliteSchemaFacts(database);
  const registryTable = isPostgresSqlConnection(database)
    ? tableExists(database, "agent_databases")
      ? { type: "table" }
      : undefined
    : schema
      ? schema.tables.has("agent_databases")
        ? { type: "table" }
        : schema.views.has("agent_databases") ||
            schema.indexes.has("agent_databases") ||
            schema.triggers.has("agent_databases")
          ? { type: "invalid" }
          : undefined
      : executeSqliteQueryTakeFirstSync(
          database,
          db.selectFrom("sqlite_master").select("type").where("name", "=", "agent_databases"),
        );
  if (!registryTable) {
    return [];
  }
  if (registryTable.type !== "table") {
    throw new Error(`EON state database ${pathname} has an invalid agent registry.`);
  }
  return executeSqliteQuerySync(
    database,
    db.selectFrom("agent_databases").selectAll().orderBy("agent_id", "asc").orderBy("path", "asc"),
  ).rows;
}

export function readAgentDatabasePreflightTargets(
  database: EngineConnection,
  registryPath: string,
) {
  return readEonAgentDatabaseRegistryRows(database, registryPath).flatMap((row) =>
    typeof row.agent_id === "string" && typeof row.path === "string"
      ? [
          {
            agentId: row.agent_id,
            path: resolveEonRegisteredAgentDatabasePath(registryPath, row.path),
          },
        ]
      : [],
  );
}

export function readRegisteredAgentDatabaseRows(
  database: EngineConnection,
  pathname: string,
  artifactPreserving: boolean,
): EonRegisteredAgentDatabase[] {
  if (isPostgresSqlConnection(database)) {
    if (artifactPreserving) {
      requireNativeDatabaseFile("postgres", "file-snapshot");
    }
  } else if (!getStateRuntimeSchemaAdmission(database)) {
    if (artifactPreserving) {
      assertCanonicalAgentDatabasesPrimaryKey(database, pathname);
    } else {
      const schema = getAdmittedSqliteSchemaFacts(database);
      if (!schema || !readableSchemas.has(schema)) {
        if (
          detectEonStateDatabaseSchemaMigrationsFromDatabase(database, pathname).some(
            ({ kind }) => STATE_SCHEMA_MIGRATION_READ_TABLES[kind].includes("agent_databases"),
          )
        ) {
          throw new Error(
            `EON state database ${pathname} has a legacy agent database registry schema; run eon doctor --fix to migrate it.`,
          );
        }
        if (schema) {
          readableSchemas.add(schema);
        }
      }
    }
  }
  return readEonAgentDatabaseRegistryRows(database, pathname).map((row) => ({
    agentId: normalizeAgentId(row.agent_id),
    path: resolveEonRegisteredAgentDatabasePath(pathname, row.path),
    schemaVersion: row.schema_version,
    lastSeenAt: row.last_seen_at,
    sizeBytes: row.size_bytes,
  }));
}
