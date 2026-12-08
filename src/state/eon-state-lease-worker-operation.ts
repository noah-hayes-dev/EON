import type { EonStateWorkerLeaseContext } from "./eon-state-lease-context.js";
import {
  withEonStateLeaseWorkerAdmission,
  withEonStateLeasesWorkerAdmission,
  type EonStateLeaseWorkerAuthority,
} from "./eon-state-lease-worker-owner.js";
import { loadEonStateLeaseWorkerStore } from "./eon-state-lease-worker-storage.js";
import type { EonStateLeaseIdentity } from "./eon-state-lease.types.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";
import type { DomainScope } from "./eon-state-worker-store.types.js";

export { prepareEonStateLeaseStorageRuntime as prepareEonStateLeaseWorkerRuntime } from "./eon-state-lease-worker-storage.js";

/** Retain the actual lease until every admitted worker transaction has settled. */
export function runWithEonStateLeaseWorker<T>(
  lease: EonStateWorkerLeaseContext,
  context: EonStateWorkerContext,
  operation: (scope: DomainScope, identity: EonStateLeaseIdentity) => Promise<T>,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<T> {
  return withEonStateLeaseWorkerAdmission(
    lease,
    context.admission.databasePath,
    async (admission) => {
      const { runEonStateWorkerOperation } = await loadEonStateLeaseWorkerStore();
      return runEonStateWorkerOperation(
        context,
        (scope) => operation(scope, admission.identity),
        {
          assertCurrent: admission.assertCurrent,
          createAdmission: admission.createAdmission,
          signal: authority?.signal,
        },
      );
    },
    authority,
  );
}

/** Share one actor operation while every original lease retains its native settlement. */
export function runWithEonStateLeasesWorker<T>(
  leases: readonly EonStateWorkerLeaseContext[],
  context: EonStateWorkerContext,
  operation: (scope: DomainScope, identities: readonly EonStateLeaseIdentity[]) => Promise<T>,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<T> {
  return withEonStateLeasesWorkerAdmission(
    leases,
    context,
    async (admission) => {
      const { runEonStateWorkerOperation } = await loadEonStateLeaseWorkerStore();
      admission.assertCurrent();
      return runEonStateWorkerOperation(
        context,
        (scope) => operation(scope, admission.identities),
        {
          assertCurrent: admission.assertCurrent,
          createAdmission: admission.createAdmission,
          signal: authority?.signal,
        },
      );
    },
    authority,
  );
}
