import { createSqliteWorkerWriteAdmission } from "../infra/sqlite-worker-store.js";
import type { StateSchemaPublicationBlocker } from "./eon-state-schema-publication.js";
import { captureEonStateWorkerContext } from "./eon-state-worker-context.js";
import { runEonStateWorkerOperation } from "./eon-state-worker-store.js";

/** Publish deferred schema metadata through the existing shared-state writer. */
export function reconcileEonStateSchemaPublicationAsync(
  options: { path?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
): Promise<StateSchemaPublicationBlocker | undefined> {
  const context = captureEonStateWorkerContext(options);
  return runEonStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "database.publishSchema", input: undefined }),
    {
      existingOnly: true,
      signal: options.signal,
      createAdmission: createSqliteWorkerWriteAdmission(context.admission.assertCurrent, [
        context.admission.databasePath,
      ]),
    },
  );
}
