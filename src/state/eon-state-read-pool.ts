import {
  ensureSqliteLibrarySelected,
  getSqliteRuntimeCapabilities,
} from "../infra/bun-sqlite-library.js";
import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import type { RetainedNativeWorkerSource } from "../infra/worker-native-lifecycle.js";
import { resolveStateReadWorkerCount } from "../infra/worker-pool-sizing.js";
import {
  DEFAULT_WORKER_PENDING_BYTES,
  DEFAULT_WORKER_PENDING_TASKS,
} from "../infra/worker-task-capacity.js";
import { createOwnedWorkerTaskPool } from "../infra/worker-task-pool.js";
import { assertEonAgentWriterReleased } from "./eon-agent-write-admission-state.js";
import type {
  EonStateReadReply,
  EonStateReadRequest,
} from "./eon-state-read.types.js";

export type ReadPool = ReturnType<
  typeof createOwnedWorkerTaskPool<EonStateReadRequest, EonStateReadReply>
>;

export function stateReadPools(state: { pool?: ReadPool; awaitedPool?: ReadPool }): ReadPool[] {
  return [state.pool, state.awaitedPool].filter((pool) => pool !== undefined);
}

export function createStateReadPool(
  workerUrl: URL,
  nativeSource?: RetainedNativeWorkerSource,
): ReadPool {
  // Library selection precedes worker creation; each worker inherits its current close fact.
  ensureSqliteLibrarySelected();
  const pool = createOwnedWorkerTaskPool<EonStateReadRequest, EonStateReadReply>(
    {
      workerUrl,
      workerOptions: { resourceLimits: { maxOldGenerationSizeMb: 512 } },
      maxWorkers: resolveStateReadWorkerCount(),
      idleTimeoutMs: SQLITE_IDLE_HANDLE_TTL_MS,
      // Keep one reader warm; release surplus isolates after a short idle period.
      burstIdleTimeoutMs: 30_000,
      maxPendingTasks: DEFAULT_WORKER_PENDING_TASKS,
      maxPendingBytes: DEFAULT_WORKER_PENDING_BYTES,
    },
    nativeSource
      ? { retainedTransport: true, nativeSource, databaseAccess: "read-only" }
      : { databaseAccess: "read-only" },
  );
  if (process.env.NODE_ENV === "test" || process.env.NODE_ENV === "development") {
    const closeResources = pool.closeResources;
    const rotate = pool.rotate;
    pool.closeResources = (key) => {
      assertEonAgentWriterReleased("close shared-state reader resources");
      return closeResources(key);
    };
    pool.rotate = () => {
      assertEonAgentWriterReleased("rotate shared-state readers");
      return rotate();
    };
  }
  return pool;
}

export function closeReadResources(pool: ReadPool, key?: string) {
  return getSqliteRuntimeCapabilities().explicitSqliteCloseReleasesNativeResources
    ? pool.closeResources(key)
    : pool.rotate();
}
