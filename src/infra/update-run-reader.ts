import type {
  EonStateDatabaseOptions,
  EonStateSchemaReadAdmission,
} from "../state/eon-state-db-contract.js";
import { createEonStateCurrentWarmReader } from "../state/eon-state-db-current-reader.js";
import { isStatePostgres } from "../state/eon-state-db-engine.js";
import {
  executeExistingEonStateRead,
  withArtifactPreservingStateReads,
  readCurrentEonStateDatabaseContentVersion,
} from "../state/eon-state-db-readonly.js";
import { tableExists } from "../state/eon-state-db-schema-helpers.js";
import type { DB } from "../state/eon-state-db.generated.js";
import type { EonStateReadOptions } from "../state/eon-state-read.types.js";
import { getNodeSqliteKysely, iterateSqliteQuerySync } from "./kysely-sync.js";
import { withUpdateRunRead } from "./update-run-read-admission.js";
import {
  decodeRun,
  readActiveUpdateRun,
  readUpdateRunRecord,
  readUpdateRuns,
  type UpdateRunListInput,
} from "./update-run-read.kernel.js";
import {
  isAcknowledgedAbandonedUpdateRun,
  type UpdateFetchFailure,
  type UpdateRunRecord,
} from "./update-run-record.js";

export function getUpdateRun(
  runId: string,
  options: EonStateDatabaseOptions = {},
): UpdateRunRecord | undefined {
  return withUpdateRunRead(
    ({ db }) => (tableExists(db, "update_runs") ? readUpdateRunRecord(db, runId) : undefined),
    options,
  );
}

export function findActiveUpdateRun(
  options: EonStateDatabaseOptions = {},
): UpdateRunRecord | undefined {
  return withUpdateRunRead(({ db }) => readActiveUpdateRun(db), options);
}

/** Previews and acknowledged abandonment cannot replace failure or completion evidence. */
export function readUpdateRunResolutionHistory(options: EonStateDatabaseOptions = {}): {
  failure?: UpdateRunRecord;
  outcome?: UpdateRunRecord;
} {
  return (
    withUpdateRunRead(({ db }) => {
      if (!tableExists(db, "update_runs")) {
        return {};
      }
      const latest = (failedOnly: boolean) => {
        const query = getNodeSqliteKysely<Pick<DB, "update_runs">>(db)
          .selectFrom("update_runs")
          .selectAll()
          .where("status", failedOnly ? "=" : "!=", failedOnly ? "failed" : "skipped")
          .orderBy("created_at_ms", "desc")
          .orderBy("run_id", "desc");
        for (const row of iterateSqliteQuerySync(db, query)) {
          const run = decodeRun(row);
          if (!isAcknowledgedAbandonedUpdateRun(run)) {
            return run;
          }
        }
        return undefined;
      };
      return { failure: latest(true), outcome: latest(false) };
    }, options) ?? {}
  );
}

export async function getUpdateRunAsync(
  runId: string,
  options: EonStateDatabaseOptions = {},
): Promise<UpdateRunRecord | undefined> {
  return await withArtifactPreservingStateReads(() =>
    readUpdateRunAsync(runId, options, { preferIndependentWarmRead: true }),
  );
}

/** The active updater already writes this ledger, so SQLite sidecars need no private copy.
 * Canonical state closure drains the retained worker before database replacement.
 */
export function getUpdateRunForProgressAsync(
  runId: string,
  options: EonStateDatabaseOptions = {},
  signal?: AbortSignal,
): Promise<UpdateRunRecord | undefined> {
  return readUpdateRunAsync(runId, options, { live: true, signal });
}

async function readUpdateRunAsync(
  runId: string,
  options: EonStateDatabaseOptions,
  readOptions: EonStateReadOptions,
): Promise<UpdateRunRecord | undefined> {
  const reply = await executeExistingEonStateRead(
    options,
    { type: "updateRuns.get", runId },
    readOptions,
  );
  if (!reply) {
    return undefined;
  }
  return reply.run;
}

export function listUpdateRuns(
  input: UpdateRunListInput = {},
  options: EonStateDatabaseOptions = {},
  openStateSchemaReadAdmission?: EonStateSchemaReadAdmission,
): UpdateRunRecord[] {
  return (
    withUpdateRunRead(
      ({ db }) => readUpdateRuns(db, input),
      options,
      openStateSchemaReadAdmission,
    ) ?? []
  );
}

/** Read current rows on an independent warm owner; cold reads preserve every source byte.
 * The caller still evaluates admission on every invocation; no grant is cached.
 */
export function createUpdateRunAdmissionReader(
  input: UpdateRunListInput,
  options: EonStateDatabaseOptions,
  openStateSchemaReadAdmission: EonStateSchemaReadAdmission,
): () => UpdateRunRecord[] {
  const readWarm = createEonStateCurrentWarmReader(
    ({ db }) => readUpdateRuns(db, input),
    options,
    openStateSchemaReadAdmission,
  );
  let previous: { version: string; runs: UpdateRunRecord[] } | undefined;
  return () => {
    // PostgreSQL ledger writes do not change the SQLite anchor's content fingerprint.
    if (isStatePostgres()) {
      previous = undefined;
      return listUpdateRuns(input, options, openStateSchemaReadAdmission);
    }
    const warm = readWarm();
    if (warm.available) {
      previous = undefined;
      return warm.value;
    }
    const version = readCurrentEonStateDatabaseContentVersion(options);
    if (version !== undefined && previous?.version === version) {
      return previous.runs;
    }
    previous = undefined;
    const runs = listUpdateRuns(input, options, openStateSchemaReadAdmission);
    if (
      version !== undefined &&
      version === readCurrentEonStateDatabaseContentVersion(options)
    ) {
      previous = { version, runs };
    }
    return runs;
  };
}

/** Keep the fixed status projection in one read-worker snapshot. */
export async function getUpdateRunStatusAsync(
  options: EonStateDatabaseOptions = {},
): Promise<{ activeRun?: UpdateRunRecord; lastRun?: UpdateRunRecord }> {
  return readUpdateRunStatusAsync("updateRuns.status", options);
}

export async function getUpdateRunHistoryStatusAsync(
  options: EonStateDatabaseOptions = {},
  readOptions: Pick<EonStateReadOptions, "current"> = {},
): Promise<{
  activeRun?: UpdateRunRecord;
  lastRun?: UpdateRunRecord;
  expiredRun?: UpdateRunRecord;
}> {
  return readUpdateRunStatusAsync("updateRuns.historyStatus", options, readOptions);
}

async function readUpdateRunStatusAsync(
  type: "updateRuns.status" | "updateRuns.historyStatus",
  options: EonStateDatabaseOptions,
  readOptions: Pick<EonStateReadOptions, "current"> = {},
) {
  const reply = await executeExistingEonStateRead(
    options,
    { type },
    { ...readOptions, preferIndependentWarmRead: true },
  );
  return reply?.status ?? {};
}

/** Doctor retains its maintenance owner while the worker reads the private snapshot. */
export async function listUpdateRunsAsync(
  input: UpdateRunListInput = {},
  options: EonStateDatabaseOptions = {},
  readOptions: Pick<EonStateReadOptions, "current"> = {},
): Promise<UpdateRunRecord[]> {
  const reply = await withArtifactPreservingStateReads(() =>
    executeExistingEonStateRead(
      options,
      { type: "updateRuns.list", input: { ...input } },
      { ...readOptions, preferIndependentWarmRead: true },
    ),
  );
  if (!reply) {
    return [];
  }
  return reply.runs;
}

/** Only a later recorded fetch completion clears an updater fetch failure. */
export function getLatestUpdateFetchFailure(
  options: EonStateDatabaseOptions = {},
): UpdateFetchFailure | undefined {
  return withUpdateRunRead(({ db }) => {
    if (!tableExists(db, "update_runs")) {
      return undefined;
    }
    const query = getNodeSqliteKysely<Pick<DB, "update_runs">>(db)
      .selectFrom("update_runs")
      .selectAll()
      .orderBy("created_at_ms", "desc")
      .orderBy("run_id", "desc");
    let latestAtMs = -Infinity;
    let latestFailure: UpdateFetchFailure | undefined;
    // Runs can overlap: creation, heartbeats, and finalization do not order fetch outcomes.
    for (const row of iterateSqliteQuerySync(db, query)) {
      const run = decodeRun(row);
      const fetchSteps = run.steps.filter(
        ({ step }) =>
          /^git (?:fetch(?:\s|$)|target inspection fetch$)/u.test(step) ||
          step === "git import admitted target",
      );
      const failed = fetchSteps.findLast((step) => step.status === "failed");
      // A run can complete its branch fetch and then fail fetching tags.
      if (run.reason === "fetch-failed" || failed) {
        const failedAtMs = failed?.endedAtMs ?? run.finishedAtMs ?? run.updatedAtMs;
        if (failedAtMs < latestAtMs) {
          continue;
        }
        const detail = failed?.detail ?? "";
        latestAtMs = failedAtMs;
        latestFailure = {
          reason: "fetch-failed",
          failedAtMs,
          detail: /would clobber existing tag/iu.test(detail)
            ? "tag conflict"
            : /authentication|permission denied|could not read Username|access denied/iu.test(
                  detail,
                )
              ? "authentication failed"
              : /resolve host|network|timed? out|timeout|unreachable/iu.test(detail)
                ? "network error"
                : "fetch-failed",
          runId: run.runId,
        };
      } else {
        for (const step of fetchSteps) {
          // Untimed fetches cannot borrow a timestamp from later build/heartbeat activity.
          if (step.status !== "completed" || step.endedAtMs === undefined) {
            continue;
          }
          const completedAtMs = step.endedAtMs;
          // A same-time completion is not evidence that the failure was superseded.
          if (completedAtMs > latestAtMs) {
            latestAtMs = completedAtMs;
            latestFailure = undefined;
          }
        }
      }
    }
    return latestFailure;
  }, options);
}
