import { setTimeout as sleep } from "node:timers/promises";
import { computeBackoff } from "../infra/backoff.js";
import { withEngineStoreAdmission } from "../infra/database-engine/admission-scope.js";
import { isStateDatabaseMaintenanceContention } from "../infra/gateway-state-owner-record.js";
import { captureStateDatabaseAccess } from "../infra/gateway-state-owner.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import { prepareSqliteDatabaseScopedWriteRevisionForPath } from "../infra/sqlite-database-admission.js";
import { isSqliteLockError } from "../infra/sqlite-error-diagnostics.js";
import { extractSqliteTableSchema } from "../infra/sqlite-schema-sql.js";
import type { SqliteTransactionOptions } from "../infra/sqlite-transaction.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { retainEonStateDatabaseForIdle } from "./eon-state-db-cache.js";
import {
  OPENCLAW_SQLITE_BUSY_TIMEOUT_MS,
  type EonStateDatabase,
} from "./eon-state-db-contract.js";
import { isStatePostgres } from "./eon-state-db-engine.js";
import { runExistingEonStateWriteTransaction } from "./eon-state-db-existing-write.js";
import { withEonStateDatabaseReadOnly } from "./eon-state-db-readonly.js";
import {
  openEonStateDatabase,
  runEonStateWriteTransaction,
  runWithEonStateBusyTimeout,
  type EonStateDatabaseOptions,
} from "./eon-state-db.js";
import { resolveDatabasePath } from "./eon-state-db.paths.js";
import {
  createEonStateLeaseLostError,
  toEonStateLeaseVerificationError,
} from "./eon-state-lease-error.js";
import {
  LEASE_CONTENTION_RETRY_MS,
  LEASE_CONTENTION_RETRY_TIMEOUT_MS,
} from "./eon-state-lease-heartbeat-shared.js";
import {
  readEonStateLeaseExpiry,
  readEonStateLeaseLoss,
  releaseEonStateLeaseInTransaction,
  renewEonStateLeaseInTransaction,
  stateLeaseWriteScope,
} from "./eon-state-lease-store.js";
import type { EonStateLeaseIdentity } from "./eon-state-lease.types.js";
import { getEonDatabaseMaintenanceScope } from "./eon-state-maintenance-context.js";
import { OPENCLAW_STATE_SCHEMA_SQL } from "./eon-state-schema.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";

export type EonStateLeaseNativeSource = {
  context: EonStateWorkerContext;
  identity: DatabasePathIdentity;
  database?: EonStateDatabase;
};

export type EonStateLeaseDatabase = {
  scope: "shared";
  options?: EonStateDatabaseOptions;
  /** Storage compatibility only, never authority. Acquisition still claims the real lease. */
  schemaPolicy?: "existing";
};
const leaseSchema = ["schema_meta", "state_leases"]
  .map((table) =>
    extractSqliteTableSchema(OPENCLAW_STATE_SCHEMA_SQL, table, {
      endMarker: ") STRICT;",
      errorMessage: "Existing lease schema is unavailable.",
    }),
  )
  .join("\n");

export function prepareLeaseDatabase(database: EonStateLeaseDatabase): void {
  if (database.schemaPolicy !== "existing") {
    runWithEonStateBusyTimeout(() => undefined, database.options ?? {}, 0);
  }
}

export function resolveLeaseDatabasePath(database: EonStateLeaseDatabase): string {
  return database.schemaPolicy === "existing"
    ? resolveDatabasePath(database.options)
    : openEonStateDatabase(database.options).path;
}
function readLeaseDatabase<T>(
  database: EonStateLeaseDatabase,
  operation: (db: EngineConnection) => T,
): T {
  return database.schemaPolicy === "existing"
    ? withEonStateDatabaseReadOnly(({ db }) => operation(db), database.options)
    : operation(openEonStateDatabase(database.options).db);
}

export function withLeaseWriteTransaction<T>(
  database: EonStateLeaseDatabase,
  operationLabel: string,
  operation: (db: EngineConnection) => T,
  busyTimeoutMs = 0,
  singleStatement?: true,
): T {
  const transactionOptions = {
    operationLabel,
    busyTimeoutMs,
    beginLockFailureReporting: busyTimeoutMs === 0 ? "suppress" : undefined,
  } satisfies SqliteTransactionOptions;
  if (database.schemaPolicy === "existing") {
    return runExistingEonStateWriteTransaction(
      ({ db }) => operation(db),
      database.options ?? {},
      { ...transactionOptions, schemaSql: leaseSchema },
    );
  }
  // Native renewal and release are lock primitives; their callers remain outside admission.
  return withEngineStoreAdmission(() => {
    const stateDatabase = database.options?.database ?? openEonStateDatabase(database.options);
    return runEonStateWriteTransaction(
      ({ db }) => operation(db),
      { ...database.options, database: stateDatabase },
      {
        ...transactionOptions,
        singleStatement:
          singleStatement && !isPostgresSqlConnection(stateDatabase.db) ? true : undefined,
      },
    );
  });
}

export const STATE_LEASE_WRITE_BACKOFF = {
  initialMs: LEASE_CONTENTION_RETRY_MS,
  maxMs: 250,
  factor: 1.5,
  jitter: 0.25,
} as const;

export type EonStateLeaseOwnerIdentity = EonStateLeaseIdentity &
  Parameters<typeof createEonStateLeaseLostError>[0] & { leaseLabel: string };

export function createEonStateLeaseLostErrorFromDatabase(
  identity: EonStateLeaseOwnerIdentity,
  database: EonStateLeaseDatabase,
  cause?: unknown,
) {
  let loss;
  try {
    loss = readLeaseDatabase(database, (db) => readEonStateLeaseLoss(db, identity));
  } catch {
    // Expiry still fences the owner if storage or admission is unavailable.
  }
  return createEonStateLeaseLostError(identity, cause, loss);
}

export function renewEonStateLease(
  params: EonStateLeaseOwnerIdentity & {
    database: EonStateLeaseDatabase;
    operationLabel: string;
    leaseMs: number;
  },
): number {
  return withLeaseWriteTransaction(
    params.database,
    params.operationLabel === "state.lease" ? "state.lease.renew" : params.operationLabel,
    (db) => {
      const expiresAt = renewEonStateLeaseInTransaction(db, params, params.leaseMs);
      if (expiresAt === undefined) {
        throw createEonStateLeaseLostError(
          params,
          undefined,
          readEonStateLeaseLoss(db, params),
        );
      }
      return expiresAt;
    },
  );
}

export function renewEonStateLeaseForHandoff(
  params: Parameters<typeof renewEonStateLease>[0],
): number {
  try {
    return renewEonStateLease(params);
  } catch (error) {
    if (!isSqliteLockError(error)) {
      throw error;
    }
    return verifyEonStateLeaseOwnership(params);
  }
}

function assertEonStateLeaseOwnedInDatabase(
  database: EngineConnection,
  params: EonStateLeaseOwnerIdentity,
): number {
  const expiresAt = readEonStateLeaseExpiry(database, params);
  if (expiresAt === undefined) {
    throw createEonStateLeaseLostError(
      params,
      undefined,
      readEonStateLeaseLoss(database, params),
    );
  }
  return expiresAt;
}

export function verifyEonStateLeaseOwnership(
  params: EonStateLeaseOwnerIdentity & {
    database?: EonStateLeaseDatabase;
    transaction?: EngineConnection;
  },
): number {
  try {
    if (params.transaction) {
      return assertEonStateLeaseOwnedInDatabase(params.transaction, params);
    }
    const database = params.database;
    if (!database) {
      throw new Error("state lease ownership check requires a database");
    }
    const read = () =>
      readLeaseDatabase(database, (db) => assertEonStateLeaseOwnedInDatabase(db, params));
    const maintenance = getEonDatabaseMaintenanceScope();
    if (isStatePostgres() && maintenance?.ownsSchemaMaintenance) {
      // Doctor's synchronous lease check remains inside its admitted maintenance lifetime.
      maintenance.assertAdmission();
    }
    // Admit only the synchronous lease check; protected operations retain their own SQL boundary.
    return withEngineStoreAdmission(read);
  } catch (error) {
    throw toEonStateLeaseVerificationError(params, error);
  }
}

/** Only a live Gateway's retained handle can reuse its complete in-process writer epochs. */
export async function prepareEonStateLeaseVerification(
  native: EonStateLeaseNativeSource | undefined,
  identity: EonStateLeaseOwnerIdentity,
) {
  const opened = native?.database;
  // Existing-schema acquisition has no retained handle; maintenance keeps durable checks.
  if (!native || !opened || native.context.maintenanceScope || isPostgresSqlConnection(opened.db)) {
    return undefined;
  }
  const database = opened.db;
  const releaseIdle = retainEonStateDatabaseForIdle(opened);
  let retained = false;
  try {
    const source = native.context;
    const access = await captureStateDatabaseAccess(source.admission.databasePath);
    const owner = access.processOwner;
    if (owner?.role !== "gateway") {
      return undefined;
    }
    const assertAccess = await access.prepareAccess();
    const revision = prepareSqliteDatabaseScopedWriteRevisionForPath(
      source.admission.databasePath,
      [stateLeaseWriteScope(identity)],
    );
    if (!revision) {
      return undefined;
    }
    let epoch: number | undefined;
    let expiresAt = 0;
    retained = true;
    return {
      verify() {
        source.admission.assertCurrent();
        owner.assertCurrent();
        assertAccess();
        const before = !database.isOpen || database.isTransaction ? undefined : revision.read();
        // Read the epoch before expiry: a settled renewal can extend this same grant.
        if (before !== undefined && before === epoch && Date.now() < expiresAt) {
          return;
        }
        epoch = undefined;
        const verifiedExpiry = verifyEonStateLeaseOwnership({
          ...identity,
          transaction: database,
        });
        if (before !== undefined && before === revision.read()) {
          epoch = before;
          expiresAt = verifiedExpiry;
        }
      },
      release() {
        try {
          revision.release();
        } finally {
          releaseIdle();
        }
      },
    };
  } finally {
    if (!retained) {
      releaseIdle();
    }
  }
}

export function releaseEonStateLease(
  params: EonStateLeaseOwnerIdentity & {
    database: EonStateLeaseDatabase;
    operationLabel: string;
  },
): void {
  withLeaseWriteTransaction(
    params.database,
    params.operationLabel === "state.lease" ? "state.lease.release" : params.operationLabel,
    (db) => releaseEonStateLeaseInTransaction(db, params),
    0,
    true,
  );
}

export async function releaseEonStateLeaseBestEffort(
  params: Parameters<typeof releaseEonStateLease>[0],
  execute?: () => Promise<void>,
): Promise<void> {
  const startedAt = performance.now();
  let attempt = 0;
  while (true) {
    try {
      if (execute) {
        await execute();
      } else {
        releaseEonStateLease(params);
      }
      return;
    } catch (error) {
      const now = performance.now();
      const lockContention = isSqliteLockError(error);
      // A writer's transaction settles within the busy timeout every shared-state writer
      // waits for; giving up sooner reports finished work as failed.
      const deadline =
        startedAt +
        (lockContention ? OPENCLAW_SQLITE_BUSY_TIMEOUT_MS : LEASE_CONTENTION_RETRY_TIMEOUT_MS);
      if ((!lockContention && !isStateDatabaseMaintenanceContention(error)) || now >= deadline) {
        if (execute || isStateDatabaseMaintenanceContention(error)) {
          // Startup can fail before worker cleanup is available. Preserve maintenance
          // refusal so the resource owner retries this exact lease after custody ends.
          throw error;
        }
        return;
      }
      attempt += 1;
      // Cleanup outlives caller scheduling; native timers let competing writers settle.
      await sleep(Math.min(deadline - now, computeBackoff(STATE_LEASE_WRITE_BACKOFF, attempt)));
    }
  }
}
