import { assertSessionEntriesCurrentAdmission } from "../config/sessions/session-entry-current-admission.js";
import type { SessionEntriesCurrentCheck } from "../config/sessions/session-entry-current.types.js";
import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import type { EonStateDatabaseOptions } from "../state/eon-state-db.js";
import type { EonStateWorkerContext } from "../state/eon-state-worker-context.types.js";
import { runEonStateWorkerOperation } from "../state/eon-state-worker-store.js";

export type SessionWatchOptions = Pick<EonStateDatabaseOptions, "path" | "env"> & {
  now?: number;
  assertCurrent?: () => void;
  sessionEntriesCurrent?: SessionEntriesCurrentCheck;
};

export function runSessionWatchOperation<T>(
  context: EonStateWorkerContext,
  operation: Parameters<typeof runEonStateWorkerOperation<T>>[1],
  assertCurrent: () => void,
  sessionEntriesCurrent?: SessionEntriesCurrentCheck,
): Promise<T> {
  return runEonStateWorkerOperation(context, operation, {
    assertCurrent,
    createAdmission: () => ({
      nativeLocations: [context.admission.databasePath],
      admission: createSqliteWorkerOperationAdmission((request, grant) => {
        if (
          request.stage !== "prepare" &&
          request.stage !== "transaction" &&
          request.stage !== "commit"
        ) {
          throw new Error("Session watch operation requires worker admission");
        }
        context.admission.assertCurrent();
        assertSessionEntriesCurrentAdmission(request, sessionEntriesCurrent);
        assertCurrent();
        grant();
      }),
    }),
  });
}
