import { setTimeout as delay } from "node:timers/promises";
import { withEngineStoreAdmission } from "../../infra/database-engine/admission-scope.js";
import { isGatewayExternallySupervised } from "../../infra/gateway-supervision.js";
import { runSqliteReadOperationSync } from "../../infra/sqlite-schema-facts.js";
import { createSubsystemLogger } from "../../logging/subsystem.js";
import { normalizeAgentId } from "../../routing/session-key.js";
import { loadEonAgentCanonicalValidationReceipt } from "../../state/eon-agent-canonical-validation-receipt.js";
import {
  isEonAgentDatabasePathCurrent,
  readEonAgentDatabaseIdentity,
} from "../../state/eon-agent-db-identity.js";
import { retainEonAgentDatabaseReadOnly } from "../../state/eon-agent-db-readonly.js";
import {
  getEonAgentDatabaseValidation,
  hasEonAgentCanonicalValidation,
  markEonAgentCanonicalValidation,
} from "../../state/eon-agent-db-validation-cache.js";
import {
  isIncognitoEonAgentSqlitePath,
  resolveEonAgentSqlitePath,
  type EonAgentDatabaseOptions,
} from "../../state/eon-agent-db.js";
import {
  resolveEonStateDirForDatabasePath,
  resolveEonStateSqlitePath,
} from "../../state/eon-state-db.paths.js";
import {
  withSqliteReclamationWorker,
  type ClaimedReclamationWorkerUse,
} from "./session-accessor.sqlite-reclamation-worker.js";
import { runExclusiveSqliteSessionWrite } from "./session-accessor.sqlite-scope.js";
import { withSqliteMutationWorkerLifetime } from "./session-accessor.sqlite-worker-request.js";

const MAX_BATCH_ROWS = 128;
const MAX_BATCH_BYTES = 1024 * 1024;
const CONTENTION_BACKOFF_MS = [0, 25, 100, 250] as const;
const log = createSubsystemLogger("sessions/canonical-validation");
// Share only active runtime drains; native close/reopen creates a different owner.
const runtimeDrains = new Map<string, Promise<void>>();

/** Startup and Doctor certify pending rows through their retained database owner. */
export async function certifySessionCanonicalValidationPending(
  options: EonAgentDatabaseOptions,
  withWorker: ClaimedReclamationWorkerUse = withSqliteReclamationWorker,
  assertCurrentOwner?: () => void,
): Promise<void> {
  const assertOwnerCurrent = () => assertCurrentOwner?.();
  assertOwnerCurrent();
  const sourceEnv = options.env ?? process.env;
  const pathname = resolveEonAgentSqlitePath(options);
  if (isIncognitoEonAgentSqlitePath(pathname, options)) {
    return;
  }
  const native = withEngineStoreAdmission(() => retainEonAgentDatabaseReadOnly(options));
  if (!native.found) {
    return;
  }
  const { database, claim } = native;
  const validationOwner = { database, isCurrent: claim.isCurrent };
  const drainKey = readEonAgentDatabaseIdentity(database).incarnation;
  let oversizedRows = 0;
  try {
    const initialize = withEngineStoreAdmission(() =>
      runSqliteReadOperationSync(database.db, () => {
        loadEonAgentCanonicalValidationReceipt(database);
        // Import, repair, and main-key writers revoke readiness when they queue validation.
        return !hasEonAgentCanonicalValidation(database);
      }),
    );
    if (!initialize) {
      return;
    }
    let initializeCanonicalValidation = true;
    const databaseOptions = {
      agentId: normalizeAgentId(options.agentId),
      path: readEonAgentDatabaseIdentity(database).filename,
      env: {
        OPENCLAW_STATE_DIR: resolveEonStateDirForDatabasePath(
          options.database?.path ?? resolveEonStateSqlitePath(sourceEnv),
        ),
        ...(isGatewayExternallySupervised(sourceEnv)
          ? { OPENCLAW_SUPERVISOR_MODE: "external" }
          : {}),
      },
    };
    return await withSqliteMutationWorkerLifetime(
      databaseOptions,
      async ({ assertCurrent: assertReadinessCurrent }) => {
        const shareRuntimeDrain =
          withWorker === withSqliteReclamationWorker && assertCurrentOwner === undefined;
        const drain = async () => {
          let contendedBatches = 0;
          while (true) {
            assertOwnerCurrent();
            assertReadinessCurrent();
            claim.assertCurrent();
            const result = await withSqliteMutationWorkerLifetime(
              databaseOptions,
              async ({ assertCurrent, signal }) =>
                await withWorker(
                  databaseOptions,
                  claim,
                  async (worker) => {
                    const assertCommitAllowed = () => {
                      assertOwnerCurrent();
                      assertReadinessCurrent();
                      assertCurrent();
                      worker.assertCurrent(databaseOptions, claim);
                    };
                    assertCommitAllowed();
                    return await worker.runCanonicalValidation({
                      databaseOptions,
                      claim,
                      validationOwner,
                      maxRows: MAX_BATCH_ROWS,
                      maxBytes: MAX_BATCH_BYTES,
                      initializeCanonicalValidation,
                      withWriteAdmission: async (run, reclamationAdmission) =>
                        await runExclusiveSqliteSessionWrite(
                          databaseOptions,
                          async () => {
                            let refusal: { error: unknown } | undefined;
                            try {
                              assertCommitAllowed();
                            } catch (error) {
                              refusal = { error };
                            }
                            await run(refusal);
                          },
                          "session.canonical-validation.certify",
                          { reclamationAdmission },
                          "worker",
                          signal,
                        ),
                    });
                  },
                  () => {
                    assertOwnerCurrent();
                    assertReadinessCurrent();
                    assertCurrent();
                    claim.assertCurrent();
                  },
                  signal,
                ),
            );
            assertOwnerCurrent();
            assertReadinessCurrent();
            claim.assertCurrent();
            const currentValidation = getEonAgentDatabaseValidation(database);
            if (!currentValidation) {
              throw new Error("SQLite session reclamation database owner is no longer current");
            }
            oversizedRows += result.oversizedRows;
            if (!result.hasMore) {
              if (
                !isEonAgentDatabasePathCurrent(database) ||
                !markEonAgentCanonicalValidation(database)
              ) {
                throw new Error("SQLite session reclamation database owner is no longer current");
              }
              return;
            }
            if (initializeCanonicalValidation) {
              initializeCanonicalValidation = false;
              continue;
            }
            if (result.certifiedRows === 0) {
              const waitMs = CONTENTION_BACKOFF_MS[contendedBatches] ?? 250;
              contendedBatches = Math.min(contendedBatches + 1, CONTENTION_BACKOFF_MS.length - 1);
              await delay(waitMs);
            } else {
              contendedBatches = 0;
            }
            // The next batch rejoins both existing FIFOs behind already queued work.
          }
        };
        let completion: Promise<void> | undefined;
        let ownsDrain = false;
        try {
          assertOwnerCurrent();
          assertReadinessCurrent();
          claim.assertCurrent();
          completion = shareRuntimeDrain ? runtimeDrains.get(drainKey) : undefined;
          ownsDrain = completion === undefined;
          if (!completion) {
            completion = drain();
            if (shareRuntimeDrain) {
              runtimeDrains.set(drainKey, completion);
            }
          }
          await completion;
          assertOwnerCurrent();
          assertReadinessCurrent();
          claim.assertCurrent();
          if (
            !isEonAgentDatabasePathCurrent(database) ||
            !hasEonAgentCanonicalValidation(database)
          ) {
            throw new Error("SQLite session reclamation database owner is no longer current");
          }
        } finally {
          if (ownsDrain && runtimeDrains.get(drainKey) === completion) {
            runtimeDrains.delete(drainKey);
          }
        }
      },
    );
  } finally {
    claim.release();
    if (oversizedRows > 0) {
      log.warn("Canonical session validation processed oversized rows in its Worker", {
        path: pathname,
        rows: oversizedRows,
        batchByteLimit: MAX_BATCH_BYTES,
      });
    }
  }
}
