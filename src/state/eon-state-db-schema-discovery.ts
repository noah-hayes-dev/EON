import { existsSync } from "node:fs";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { hasUpdateDoctorMigrationCapture } from "../infra/update-doctor-migration-context.js";
import type {
  EonStateDatabaseOptions,
  EonStateDatabaseSchemaMigration,
} from "./eon-state-db-contract.js";
import { isStatePostgres } from "./eon-state-db-engine.js";
import {
  withExistingEonStateDatabaseArtifactPreservingReadOnly,
  withExistingEonStateDatabaseArtifactPreservingReadOnlyAsync,
} from "./eon-state-db-readonly.js";
import { detectEonStateDatabaseSchemaMigrationsFromDatabase } from "./eon-state-db-schema-repair.js";
import { resolveDatabasePath } from "./eon-state-db.paths.js";

/** Doctor prepares its private source before entering synchronous schema inspection. */
export async function detectEonStateDatabaseSchemaMigrationsAsync(
  options: EonStateDatabaseOptions = {},
): Promise<EonStateDatabaseSchemaMigration[]> {
  const pathname = resolveDatabasePath(options);
  return (
    (await withExistingEonStateDatabaseArtifactPreservingReadOnlyAsync(
      ({ db }) =>
        isPostgresSqlConnection(db)
          ? []
          : detectEonStateDatabaseSchemaMigrationsFromDatabase(db, pathname),
      { ...options, path: pathname },
    )) ?? []
  );
}

export function detectEonStateDatabaseSchemaMigrations(
  options: EonStateDatabaseOptions = {},
  behavior: { artifactPreservingReadOnly?: boolean } = {},
): EonStateDatabaseSchemaMigration[] {
  const pathname = resolveDatabasePath(options);
  if (!existsSync(pathname)) {
    return [];
  }
  if (
    isStatePostgres() ||
    behavior.artifactPreservingReadOnly ||
    hasUpdateDoctorMigrationCapture()
  ) {
    return (
      withExistingEonStateDatabaseArtifactPreservingReadOnly(
        ({ db }) => {
          if (isPostgresSqlConnection(db)) {
            // PostgreSQL's engine owner admits its migrations; these inspect legacy SQLite layouts.
            return [];
          }
          return detectEonStateDatabaseSchemaMigrationsFromDatabase(db, pathname);
        },
        { ...options, path: pathname },
      ) ?? []
    );
  }
  const db = openSqliteReadOnlyDatabase(pathname, { readOnly: true });
  try {
    return detectEonStateDatabaseSchemaMigrationsFromDatabase(db, pathname);
  } finally {
    db.close();
  }
}
