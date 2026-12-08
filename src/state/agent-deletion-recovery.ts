import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { releaseAgentDatabaseHeldAdmission } from "./agent-database-admission.js";
import type { AgentDeletionRecoveryHoldPredicate } from "./agent-deletion-journal-recovery.kernel.js";
import { captureEonStateWorkerContext } from "./eon-state-worker-context.js";
import { runEonStateWorkerOperation } from "./eon-state-worker-store.js";

/** Resolve the captured recovery holds while creation retains its original path authority. */
export async function resolveAgentDeletionRecoveryHoldsInWorker(
  predicate: AgentDeletionRecoveryHoldPredicate,
  paths: string[],
  assertCurrent: () => void,
): Promise<void> {
  const context = captureEonStateWorkerContext();
  const input = { predicate, paths };
  await runEonStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "agentRecovery.resolveHolds", input }),
    {
      assertCurrent,
      createAdmission: () => ({
        nativeLocations: [context.admission.databasePath],
        admission: createSqliteWorkerOperationAdmission((request, grant) => {
          if (request.stage !== "transaction" && request.stage !== "commit") {
            throw new Error("Agent recovery requires transaction admission");
          }
          context.admission.assertCurrent();
          assertCurrent();
          grant();
        }),
      }),
    },
  );
  releaseAgentDatabaseHeldAdmission(paths, { env: context.environment });
}
