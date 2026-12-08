import type { EonStateDatabaseOptions } from "../state/eon-state-db-contract.js";
import type { EonStateWorkerLeaseContext } from "../state/eon-state-lease-context.js";
import type { EonStateWorkerContext } from "../state/eon-state-worker-context.types.js";

export type TemplateMutationStateOptions = EonStateDatabaseOptions & {
  stateMode?: "worker";
  assertCurrent?: () => void;
  prepareEffect?: () => Promise<void>;
  leaseSet?: {
    context: EonStateWorkerContext;
    leases: readonly EonStateWorkerLeaseContext[];
  };
};
