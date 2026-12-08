import { createAbortError } from "../../infra/abort-signal.js";
import { withEonAgentDatabaseReadOnly } from "../../state/eon-agent-db-readonly.js";
import { isAgentDatabaseClosing } from "../../state/eon-agent-db-resources.js";
import {
  resolveEonAgentSqlitePath,
  type EonAgentDatabaseOptions,
} from "../../state/eon-agent-db.js";
import {
  captureEonAgentDatabaseExecutionAsync,
  supportsEonAgentDatabaseExecution,
} from "../../state/eon-agent-execution.js";
import { sessionTranscriptIndexNeedsReconcile } from "./session-transcript-index.js";
import { withSessionHistoryWorkerDatabase } from "./session-transcript-worker-runtime.js";

export type SessionTranscriptReconcileParams = EonAgentDatabaseOptions & {
  preferredSessionId?: string;
  assertCurrent?: () => void;
  signal?: AbortSignal;
};

export type PreparedReconcileParams = SessionTranscriptReconcileParams & {
  env: NodeJS.ProcessEnv;
};
export function prepareReconcileParams(
  params: SessionTranscriptReconcileParams,
): PreparedReconcileParams {
  const path = resolveEonAgentSqlitePath(params);
  // Deferred work retains the state owner selected before scheduling or admission.
  return {
    ...params,
    path,
    env: { ...(params.env ?? process.env) },
  };
}

/** Observe readiness without rebuilding or sweeping projections. */
export async function readSessionTranscriptProjectionStatus(
  databaseOptions: PreparedReconcileParams,
  sessionId: string,
  abortSignal?: AbortSignal,
): Promise<boolean> {
  if (supportsEonAgentDatabaseExecution(databaseOptions)) {
    const closing = isAgentDatabaseClosing({
      agentId: databaseOptions.agentId,
      path: resolveEonAgentSqlitePath(databaseOptions),
    });
    if (closing) {
      if (abortSignal?.aborted) {
        throw createAbortError("Operation aborted", { cause: abortSignal.reason });
      }
      // Readiness is best effort during retirement; the close caller owns settlement.
      return false;
    }
    const execution = await captureEonAgentDatabaseExecutionAsync(databaseOptions);
    try {
      execution.assertCurrent();
      return await withSessionHistoryWorkerDatabase(databaseOptions, (owner) =>
        owner.readProjectionStatus({ env: databaseOptions.env, sessionId }, abortSignal),
      );
    } finally {
      await execution.release();
    }
  }
  const pending = withEonAgentDatabaseReadOnly(
    ({ db }) => sessionTranscriptIndexNeedsReconcile(db, sessionId),
    databaseOptions,
  );
  return pending.found && pending.value;
}
