import { MessagePort } from "node:worker_threads";
import { withSqliteWorkerOperationAdmissionAsync } from "../../infra/sqlite-worker-operation-admission.js";
import type { EonAgentDatabaseValidation } from "../../state/eon-agent-db-validation-cache.js";
import {
  withEonAgentDatabaseAdmission,
  type EonAgentDatabase,
  type EonAgentDatabaseOptions,
  type EonAgentDatabaseWriteAdmission,
} from "../../state/eon-agent-db.js";
import { SqliteReclamationRequestRefusedError } from "./session-accessor.sqlite-reclamation-commit.js";

export function withWorkerWriteAdmission<T>(
  port: MessagePort,
  operationId: number,
  databaseOptions: EonAgentDatabaseOptions,
  operation: (database: EonAgentDatabase) => T | Promise<T>,
  assertSourceCurrent?: () => void,
  releaseAfterOperation = false,
): Promise<T> {
  let finalAdmission = false;
  const withAdmission: EonAgentDatabaseWriteAdmission = async (run) => {
    const admission = await new Promise<{
      allowed: boolean;
      validation?: EonAgentDatabaseValidation;
      integrityRevoked?: boolean;
      databaseAdmissionPort?: MessagePort;
    }>((resolve, reject) => {
      const receive = (admissionMessage: {
        type: string;
        operationId: number;
        allowed: boolean;
        validation?: EonAgentDatabaseValidation;
        integrityRevoked?: boolean;
        databaseAdmissionPort?: MessagePort;
      }) => {
        cleanup();
        resolve(admissionMessage);
      };
      const closed = () => {
        cleanup();
        reject(new Error("SQLite reclamation parent closed during database admission"));
      };
      const cleanup = () => {
        port.off("message", receive);
        port.off("close", closed);
      };
      port.on("message", receive);
      port.once("close", closed);
      port.postMessage({
        type: "admission-request",
        operationId,
      });
    });
    const invoke = () =>
      run(
        () => {
          if (!admission.allowed) {
            throw new SqliteReclamationRequestRefusedError(
              "SQLite reclamation database admission was revoked",
            );
          }
          assertSourceCurrent?.();
        },
        admission.validation,
        admission.integrityRevoked,
      );
    const metadata = admission.databaseAdmissionPort;
    const value = await (async () => {
      try {
        return metadata instanceof MessagePort
          ? await withSqliteWorkerOperationAdmissionAsync({ port: metadata }, invoke)
          : await invoke();
      } finally {
        metadata?.close();
      }
    })();
    if (!finalAdmission) {
      port.postMessage({
        type: "admission-release",
        operationId,
      });
    }
    return value;
  };
  return withEonAgentDatabaseAdmission(databaseOptions, withAdmission, (database) => {
    finalAdmission = !releaseAfterOperation;
    return operation(database);
  });
}
