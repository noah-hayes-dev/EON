import { statSync } from "node:fs";
import {
  assertNodeSqliteDisposalAllowed,
  disposeNodeSqliteDependents,
} from "../infra/kysely-sync-cache-state.js";
import { isPostgresSqlConnection, sqlPublicationAnchor } from "../infra/sql-connection.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import {
  prepareSqliteDatabaseCleanClose,
  revokeSqliteDatabaseAdmissionsForPath,
} from "../infra/sqlite-database-admission.js";
import { releaseAgentCreationClaimHandle } from "./agent-creation-claim.js";
import { releaseAgentDeletionDatabaseCleanup } from "./agent-deletion-cleanup.js";
import type { EonAgentDatabase } from "./eon-agent-db-contract.js";
import {
  isEonAgentDatabasePathCurrent,
  readEonAgentDatabaseIdentity,
} from "./eon-agent-db-identity.js";
import { releaseEonAgentDatabaseLease } from "./eon-agent-db-lease.js";
import { invalidateEonAgentDatabaseValidation } from "./eon-agent-db-validation-cache.js";

/** Include the asynchronous maintenance join in the native owner's close receipt. */
export async function stopAgentDatabaseWalMaintenance(
  database: EonAgentDatabase,
): Promise<void> {
  const startedAt = performance.now();
  await database.walMaintenance.stop();
  database.closeTiming = { startedAt, walStopMs: performance.now() - startedAt };
}

/** Native handle close uses the lifecycle owner's existing leases and validation. */
export function createAgentDatabaseHandleCloser(cache: {
  leases: Map<string, { leaseId: string; env: NodeJS.ProcessEnv }>;
  failures: ReadonlyMap<string, unknown>;
  idleTimers: WeakMap<EonAgentDatabase["db"], Disposable>;
}) {
  return function closeCachedEonAgentDatabase(database: EonAgentDatabase) {
    const timing = database.closeTiming ?? { startedAt: performance.now() };
    delete database.closeTiming;
    // Retiring handles checkpoint once without waiting for peer readers.
    const lease = cache.leases.get(database.path);
    const alreadyClosed = !database.db.isOpen;
    const priorCheckpointError = database.walMaintenance.health?.state === "error";
    const postgres = isPostgresSqlConnection(database.db);
    const anchor = sqlPublicationAnchor(database.db);
    assertNodeSqliteDisposalAllowed(anchor);
    using seal = !alreadyClosed && !postgres ? prepareSqliteDatabaseCleanClose(anchor) : undefined;
    let clean: { path: string; publishSeal: () => boolean } | undefined;
    let retainRuntimeProof: boolean;
    try {
      if (!alreadyClosed && !postgres) {
        setSqliteBusyTimeout(anchor, 0);
      }
      disposeNodeSqliteDependents(anchor);
      const checkpointAt = performance.now();
      database.walMaintenance.close({ checkpointMode: "TRUNCATE" });
      timing.checkpointMs = performance.now() - checkpointAt;
      const healthy =
        !cache.failures.has(database.path) &&
        !priorCheckpointError &&
        database.walMaintenance.health?.state !== "error";
      const pathCurrent = !alreadyClosed && healthy && isEonAgentDatabasePathCurrent(database);
      timing.checkpoint = {
        alreadyClosed,
        pathCurrent,
        state: database.walMaintenance.health?.state,
        logFrames: database.walMaintenance.health?.logFrames,
        checkpointedFrames: database.walMaintenance.health?.checkpointedFrames,
      };
      // Healthy peer handles keep runtime proof; restart proof still needs an empty WAL.
      retainRuntimeProof = healthy && (alreadyClosed || pathCurrent);
      const nativeCloseAt = performance.now();
      if (database.db.isOpen) {
        database.db.close();
      }
      if (postgres && anchor.isOpen) {
        anchor.close();
      }
      timing.nativeCloseMs = performance.now() - nativeCloseAt;
      if (pathCurrent && !postgres) {
        const { canonicalPath } = readEonAgentDatabaseIdentity(database);
        // Native last-close may finish a checkpoint; a pinned WAL must remain unsealed.
        const walBytes = statSync(`${canonicalPath}-wal`, { throwIfNoEntry: false })?.size ?? 0;
        timing.checkpoint.walBytes = walBytes;
        if (seal && walBytes === 0) {
          clean = { path: database.path, publishSeal: seal.publish };
        }
      }
    } catch (error) {
      if (lease) {
        invalidateEonAgentDatabaseValidation(database.path, "a failed close");
        revokeSqliteDatabaseAdmissionsForPath(database.path);
      }
      throw error;
    }
    let incomplete = false;
    if (lease) {
      const receipt = releaseEonAgentDatabaseLease(
        lease.leaseId,
        { env: lease.env, initializationAgentPaths: [database.path] },
        clean ??
          (retainRuntimeProof ? (postgres ? "postgres-closed" : "uncheckpointed") : undefined),
        timing,
      );
      // Native last-close can empty even a blocked WAL. Only a healthy writer whose
      // lease actually settled with frames still pinned needs a later checkpoint.
      incomplete =
        receipt === "checkpoint-incomplete" &&
        timing.checkpoint.pathCurrent &&
        timing.checkpoint.state === "blocked" &&
        (timing.checkpoint.walBytes ?? 0) > 0;
      cache.leases.delete(database.path);
    }
    releaseAgentDeletionDatabaseCleanup(database);
    releaseAgentCreationClaimHandle(database);
    cache.idleTimers.get(database.db)?.[Symbol.dispose]();
    cache.idleTimers.delete(database.db);
    return incomplete ? "checkpoint-incomplete" : "closed";
  };
}
