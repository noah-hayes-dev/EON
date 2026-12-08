import fs from "node:fs";
import { resolveSqliteDatabaseFilePaths } from "../infra/sqlite-files.js";
import { clearEonDatabaseQuarantine } from "../state/eon-quarantine-store.js";
import {
  assertEonStateDatabaseForMaintenance,
  clearEonStateDatabaseOpenFailure,
  ensureEonStatePermissions,
  isEonStateDatabaseOpen,
} from "../state/eon-state-db.js";
import { resolveEonStateSqlitePath } from "../state/eon-state-db.paths.js";
import { assertEonStateWriteAllowed } from "../state/eon-state-ownership.js";
import { compactDoctorSqliteFile } from "./doctor-sqlite-compact.js";
import { withDoctorSqliteMaintenanceLock } from "./doctor-sqlite-maintenance-lock.js";

/** Compact only the canonical shared state database resolved for this invocation. */
export async function runDoctorStateSqliteCompact(options: { env?: NodeJS.ProcessEnv } = {}) {
  const env = options.env ?? process.env;
  const sqlitePath = resolveEonStateSqlitePath(env);
  const stat = fs.lstatSync(sqlitePath, { throwIfNoEntry: false });
  if (!stat) {
    return {
      mode: "compact" as const,
      path: sqlitePath,
      reason: "missing" as const,
      skipped: true as const,
    };
  }
  if (!stat.isFile()) {
    throw new Error(`EON state database is not a regular file: ${sqlitePath}`);
  }
  return await withDoctorSqliteMaintenanceLock({
    env,
    operation: "state SQLite compaction",
    protectedPaths: resolveSqliteDatabaseFilePaths(sqlitePath),
    run: (authority) => {
      authority.assertCurrent();
      if (isEonStateDatabaseOpen()) {
        throw new Error(
          "The shared EON state database is already open in this process. Stop EON and retry.",
        );
      }

      const compact = compactDoctorSqliteFile({
        afterSuccess: () => {
          if (!clearEonDatabaseQuarantine(sqlitePath, { env })) {
            throw new Error(
              `EON state database ${sqlitePath} was compacted, but its persisted quarantine record could not be cleared. Rerun eon doctor --fix so the database is not refused again.`,
            );
          }
          clearEonStateDatabaseOpenFailure(sqlitePath);
          ensureEonStatePermissions(sqlitePath, env);
        },
        sqlitePath,
        validateBeforeMutation: (database) => {
          authority.assertCurrent();
          assertEonStateWriteAllowed({ database, databasePath: sqlitePath, env });
          assertEonStateDatabaseForMaintenance(database, { pathname: sqlitePath });
        },
      });
      return {
        ...compact,
        mode: "compact" as const,
        path: sqlitePath,
        skipped: false as const,
      };
    },
  });
}
