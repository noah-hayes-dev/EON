import type { captureRuntimeWorkerSource } from "../infra/runtime-worker-generation.js";
import type { SqliteWorkerAdmissionCleanup } from "../infra/sqlite-worker-broker.types.js";
import type {
  getSqliteWorkerActorIdentity,
  SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";
import type { EonStateWorkerOperations } from "./eon-state-worker-contract.js";

export type Store = SqliteWorkerStore<EonStateWorkerOperations>;
export type DomainScope = Pick<SqliteWorkerStore<EonStateWorkerOperations>, "execute">;
export type IdleTimer = ReturnType<typeof setTimeout> & { unref?: () => void };
export type Entry = {
  source: ReturnType<typeof captureRuntimeWorkerSource>;
  context: EonStateWorkerContext;
  opening: Promise<Store | undefined>;
  existingOnly: boolean;
  store?: Store;
  actor?: ReturnType<typeof getSqliteWorkerActorIdentity>;
  bound?: boolean;
  cleanup?: SqliteWorkerAdmissionCleanup;
  nativeLostListeners: Set<() => void>;
  activeOperations: number;
  idleTimer?: IdleTimer;
  idleSince?: number;
};
