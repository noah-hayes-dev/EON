import type { SqliteWorkerCommand } from "../infra/sqlite-worker-contract.js";
import { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { releaseExitedEonAgentDatabaseLeaseInDatabase } from "./eon-agent-db-lease-rows.js";
import { requireEonStateDatabaseIdentity } from "./eon-state-db-cache.js";
import type { EonStateDatabase } from "./eon-state-db-contract.js";
import { runEonStateWriteTransaction } from "./eon-state-db.js";
import type { EonStateWorkerCleanupOperations } from "./eon-state-worker-contract.js";

export function executeAgentDatabaseCleanupCommand(
  command: SqliteWorkerCommand<
    Pick<EonStateWorkerCleanupOperations, "agentDatabases.releaseExitedLease">
  >,
  database: EonStateDatabase,
  env: NodeJS.ProcessEnv,
): void {
  runEonStateWriteTransaction(
    (current) => {
      if (
        current.path !== command.input.sharedStatePath ||
        requireEonStateDatabaseIdentity(current).key !== command.input.sharedStateIdentity
      ) {
        throw new Error("Retired agent cleanup cannot adopt a replacement shared database");
      }
      releaseExitedEonAgentDatabaseLeaseInDatabase(
        current.db,
        command.input,
        command.input.outcome,
        () =>
          requestSqliteWorkerOperationAdmission({
            stage: "prepare",
            facts: "agent-integrity-invalidated",
          }),
      );
    },
    { database, path: database.path, env },
  );
}
