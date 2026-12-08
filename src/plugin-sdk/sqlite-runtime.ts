// Narrow SQLite schema, path, and transaction helpers for first-party runtime.

export type { Generated, Selectable } from "kysely";
export { runQueuedStoreWrite, type StoreWriterQueue } from "../shared/store-writer-queue.js";
export { hasSqliteWorkerOutcomeUnknown } from "../infra/sqlite-worker-contract.js";
export { isSqliteSnapshotCapacityError } from "../infra/sqlite-snapshot-capacity-error.js";
export {
  openSqliteWorkerStore,
  runSqliteWorkerStoreOperation,
  runSqliteWorkerStoreWrite,
  SqliteWorkerError,
  type SqliteWorkerBackend,
  type SqliteWorkerCommand,
  type SqliteWorkerOperations,
  type SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
export { requestSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
export {
  readSqliteDatabaseScopedWriteTokenForPath,
  readSqliteDatabaseWriteTokenForPath,
  retireSqliteDatabaseAdmissionForPath,
} from "../infra/sqlite-database-admission.js";
export {
  openEonAgentSqliteWorkerStore,
  openEonAgentSqliteWorkerStoreV2,
  type EonAgentSqliteWorkerStore,
  type EonAgentSqliteWorkerAuthorityV2,
  type EonAgentSqliteWorkerStoreV2,
} from "../state/eon-agent-worker-store.js";

export {
  ensureEonAgentDatabaseSchema,
  resolveEonAgentSqlitePath,
} from "../state/eon-agent-db.js";
export { withEonAgentDatabaseReadOnly } from "../state/eon-agent-db-readonly.js";
export { withFreshEonAgentDatabaseReadOnly } from "../state/eon-agent-db-readonly-open.js";
export { readEonAgentDatabaseIdentity } from "../state/eon-agent-db-identity.js";
export {
  captureEonAgentDatabaseExecution,
  supportsEonAgentDatabaseExecution,
} from "../state/eon-agent-execution.js";
export type { EonAgentDatabaseExecution } from "../state/eon-agent-execution-contract.js";
export { assertEonAgentDatabaseForMaintenance } from "../state/eon-agent-db-maintenance.js";
export { ensureEonAgentStandingIntentsSchema } from "../state/eon-agent-standing-intents-schema.js";
export {
  compileSqliteQueryBindings,
  enableNodeSqliteKyselyStatementCache,
  sqliteStringSet,
} from "../infra/kysely-sync.js";
export { resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
export { withSqliteReadOnlyInspection } from "../infra/sqlite-maintenance-inspection.js";
export {
  prepareSqliteReadOnlyLocation,
  prepareSqliteReadOnlyLocationSync,
  startSqliteReadOnlyLocationAsync,
} from "../infra/sqlite-snapshot-source.js";
export { assertTransactionUsable } from "../infra/sqlite-transaction.js";
export {
  borrowEonAgentDatabase,
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
  iterateSqliteQuerySync,
  openNodeSqliteDatabase,
  openEonAgentDatabase,
  prepareSqliteQuerySync,
  runEonAgentWriteAdmission,
  runSqliteImmediateTransaction,
  runSqliteImmediateTransactionSync,
  withEonAgentDatabaseAsync,
  withEonAgentDatabaseWrite,
} from "./sqlite-runtime-legacy.js";
export { tableExists } from "../state/eon-state-db-schema-helpers.js";
