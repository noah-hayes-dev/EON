import { assertDatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import {
  deferSqliteWorkerCommitReceipt,
  requestSqliteWorkerOperationAdmission,
} from "../infra/sqlite-worker-operation-admission.js";
import type { AgentDatabaseRegistryWorkerOperations } from "./eon-agent-db-contract.js";
import { unregisterEonAgentDatabase } from "./eon-agent-db-registry.js";
import { requireEonStateDatabaseIdentity } from "./eon-state-db-cache.js";
import { runEonStateWriteTransaction } from "./eon-state-db.js";
import type { WorkerOperationHandlers } from "./worker-operation-registry.js";

export const agentDatabaseRegistryOperations = {
  "agentDatabaseRegistry.remove": (
    input: AgentDatabaseRegistryWorkerOperations["agentDatabaseRegistry.remove"]["input"],
    { stateOptions },
  ) => {
    const options = stateOptions();
    return runEonStateWriteTransaction((database) => {
      requestSqliteWorkerOperationAdmission({ stage: "transaction", facts: undefined });
      assertDatabasePathIdentity(input.agentPath, input.identity);
      unregisterEonAgentDatabase({
        agentId: input.agentId,
        path: input.agentPath,
        env: options.env,
      });
      requestSqliteWorkerOperationAdmission({ stage: "commit", facts: undefined });
      const receipt = {
        agentId: input.agentId,
        agentPath: input.agentPath,
        stateDatabasePath: database.path,
        stateDatabaseIdentity: requireEonStateDatabaseIdentity(database).key,
      };
      deferSqliteWorkerCommitReceipt(database.db, receipt);
      return receipt;
    }, options);
  },
} satisfies WorkerOperationHandlers;
