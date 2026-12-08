import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import type { SqliteWorkerStateContext } from "../infra/sqlite-worker-state-context.js";
import { runPluginSharedStateWork } from "../plugins/plugin-shared-state-admission.js";
import {
  getEonStateDatabaseTerminalFailureAsync,
  recordEonStateDatabaseOpenFailure,
  eonStateDatabaseCache,
} from "./eon-state-db-cache.js";
import { findEonStateDatabaseFailure } from "./eon-state-db-failure.js";
import type { EonDatabaseMaintenanceScope } from "./eon-state-maintenance-context.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";
import type {
  EonStateWorkerOperations,
  EonStateWorkerOperationOptions as OperationOptions,
} from "./eon-state-worker-contract.js";
import { hydrateEonStateWorkerError } from "./eon-state-worker-error.js";
import {
  retainEonStateWorkerLease,
  type EonStateWorkerLease,
} from "./eon-state-worker-lease.js";
import {
  runWithCapturedWorkerContext,
  runWithEonStateWorkerStore,
} from "./eon-state-worker-operation.js";
import { getEonStateWorkerOwner as owner } from "./eon-state-worker-owner.js";
import type { DomainScope } from "./eon-state-worker-store.types.js";

export type { EonStateWorkerLease } from "./eon-state-worker-lease.js";

/** Retired cleanup uses the retained owner's backend without renewing read admission. */
export function openEonStateWorkerCleanupStore(
  databasePath: string,
  context: SqliteWorkerStateContext,
  assertOwned: () => void,
  identity: DatabasePathIdentity,
  maintenanceScope?: EonDatabaseMaintenanceScope,
) {
  return owner().openCleanup(databasePath, context, assertOwned, identity, maintenanceScope);
}

export async function executeEonStateWorker<Key extends keyof EonStateWorkerOperations>(
  context: EonStateWorkerContext,
  command: { type: Key; input: EonStateWorkerOperations[Key]["input"] },
): Promise<EonStateWorkerOperations[Key]["output"]> {
  const result = await runEonStateWorkerOperation(context, (scope) => scope.execute(command));
  context.admission.assertCurrent();
  return result;
}

/** Retain the canonical actor for capture callbacks and their terminal writes. */
export function createEonStateWorkerLease(
  context: EonStateWorkerContext,
  finalize?: (scope: DomainScope) => Promise<void>,
  onNativeLost?: () => void,
): EonStateWorkerLease {
  return retainEonStateWorkerLease(
    context,
    {
      open: (captured) => owner().open(captured),
      retainOperation: (store, listener) => owner().retainOperation(store, listener),
    },
    finalize,
    onNativeLost,
  );
}

/** Retain the actor through its durable result and main-process reconciliation. */
export function runEonStateWorkerOperation<T>(
  context: EonStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options?: OperationOptions & { existingOnly?: false },
): Promise<T>;
export function runEonStateWorkerOperation<T>(
  context: EonStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options: OperationOptions & { existingOnly: boolean },
): Promise<T | undefined>;
export async function runEonStateWorkerOperation<T>(
  context: EonStateWorkerContext,
  operation: (scope: DomainScope) => Promise<T>,
  options?: OperationOptions,
): Promise<T | undefined> {
  return runPluginSharedStateWork(() =>
    runWithCapturedWorkerContext(context, async () => {
      try {
        options?.signal?.throwIfAborted();
        context.admission.assertCurrent();
        options?.assertCurrent?.();
        const failure = await getEonStateDatabaseTerminalFailureAsync(
          context,
          options?.signal,
        );
        if (failure) {
          throw failure;
        }
        context.admission.assertCurrent();
        options?.assertCurrent?.();
        const store = await owner().open(context, options);
        if (!store) {
          options?.signal?.throwIfAborted();
          context.admission.assertCurrent();
          if (options?.existingOnly) {
            return undefined;
          }
          throw new Error("Canonical shared-state worker did not open its database");
        }
        const releaseOperation = owner().retainOperation(store);
        try {
          options?.signal?.throwIfAborted();
          context.admission.assertCurrent();
          options?.assertCurrent?.();
          return await runWithEonStateWorkerStore(
            store,
            context,
            operation,
            options?.assertCurrent,
            options?.createAdmission,
            options?.signal,
          );
        } finally {
          // The owner observes retirement; other clients may await this operation's result.
          void releaseOperation();
        }
      } catch (error) {
        const hydrated = hydrateEonStateWorkerError(error);
        const failure = findEonStateDatabaseFailure(hydrated, context.admission.databasePath);
        if (
          failure &&
          !eonStateDatabaseCache.getEonStateDatabaseRecordedFailure(
            context.admission.databasePath,
          )
        ) {
          try {
            context.admission.assertCurrent();
          } catch {
            // A retired generation cannot publish a refusal against its replacement.
            throw hydrated;
          }
          recordEonStateDatabaseOpenFailure(context.admission.databasePath, failure);
        }
        throw hydrated;
      }
    }),
  );
}
