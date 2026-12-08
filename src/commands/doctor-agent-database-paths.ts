import { existsSync } from "node:fs";
import { note } from "../../packages/terminal-core/src/note.js";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { readOnlyOpenWouldCreateSqliteSidecars } from "../infra/sqlite-files.js";
import {
  planEonAgentDatabasePathRepairs,
  repairEonAgentDatabasePaths,
} from "../state/eon-agent-db-path-repair.js";
import { invalidateRegisteredAgentDatabasesMemo } from "../state/eon-agent-db-registry-listing.js";
import { withExistingEonStateDatabaseCurrentReadOnly } from "../state/eon-state-db-readonly.js";
import type { DB } from "../state/eon-state-db.generated.js";
import { runEonStateWriteTransaction } from "../state/eon-state-db.js";
import { resolveEonStateSqlitePath } from "../state/eon-state-db.paths.js";
import { isUpdateDoctorLintPass } from "./doctor/shared/update-phase.js";

/** Repair the inventory only before an updater captures its exact-path baseline. */
export function noteDoctorAgentDatabasePathHealth(params: {
  env: NodeJS.ProcessEnv;
  shouldRepair: boolean;
}): string[] {
  if (!params.shouldRepair || !agentDatabasePathRepairsMayExist(params.env)) {
    return [];
  }
  const report = runEonStateWriteTransaction(
    (database) => repairEonAgentDatabasePaths(database, isUpdateDoctorLintPass(params.env)),
    { env: params.env },
    { operationLabel: "doctor.agent-database-paths" },
  );
  if (report.repaired > 0) {
    invalidateRegisteredAgentDatabasesMemo({ env: params.env });
    note(`Repaired ${report.repaired} agent database path registration(s).`, "Doctor changes");
  }
  if (report.warnings.length > 0) {
    note(report.warnings.join("\n"), "Doctor warnings");
  }
  return report.warnings;
}

/**
 * Read-only: the registrations the repair would change, read directly from the existing state
 * database (no copy, no write admission). Zero without a database.
 */
function countEonAgentDatabasePathRepairs(env: NodeJS.ProcessEnv): number {
  return (
    withExistingEonStateDatabaseCurrentReadOnly(
      ({ db, path }) =>
        planEonAgentDatabasePathRepairs(
          path,
          executeSqliteQuerySync(
            db,
            getNodeSqliteKysely<Pick<DB, "agent_databases">>(db)
              .selectFrom("agent_databases")
              .selectAll()
              .orderBy("last_seen_at", "desc")
              .orderBy("path"),
          ).rows,
        ).pending,
      { env, allowNativeRead: true },
    ) ?? 0
  );
}

/**
 * Read first: a clean registry needs no write transaction on the shared state database. A
 * database no connection holds open goes straight to the write transaction, whose connection
 * removes the sidecars on close; a read-only open would create them and leave them behind.
 */
function agentDatabasePathRepairsMayExist(env: NodeJS.ProcessEnv): boolean {
  const statePath = resolveEonStateSqlitePath(env);
  try {
    return (
      (existsSync(statePath) && readOnlyOpenWouldCreateSqliteSidecars(statePath)) ||
      countEonAgentDatabasePathRepairs(env) > 0
    );
  } catch {
    // The write transaction reports an unreadable registry.
    return true;
  }
}
