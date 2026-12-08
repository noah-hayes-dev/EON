import { AsyncLocalStorage } from "node:async_hooks";
import {
  createSqliteWorkerOperationAdmission,
  type SqliteWorkerAdmissionFactory,
} from "../infra/sqlite-worker-operation-admission.js";
import {
  getSqliteWorkerActorIdentity,
  runSqliteWorkerStoreOperation,
} from "../infra/sqlite-worker-store.js";
import { StateDatabaseReadAdmissionInvalidatedError } from "./eon-state-db-async-lifecycle.js";
import { eonStateDatabaseCache } from "./eon-state-db-cache.js";
import {
  getExistingEonStateSchemaPath,
  isExistingEonStateSchema,
} from "./eon-state-db-schema-policy.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";
import type { EonStateWorkerOperations } from "./eon-state-worker-contract.js";
import type { Store } from "./eon-state-worker-store.types.js";

/** A live alias cannot authorize a worker still bound to a vanished opening path. */
export function assertEonStateWorkerActorPath(
  actor: ReturnType<typeof getSqliteWorkerActorIdentity>,
): void {
  const identity = eonStateDatabaseCache.getKnownEonStateDatabaseIdentity(
    actor.databasePath,
  );
  if (identity?.key !== actor.key) {
    throw new StateDatabaseReadAdmissionInvalidatedError(
      "Shared-state worker opening path changed",
    );
  }
}

export function runWithCapturedWorkerContext<T>(
  context: EonStateWorkerContext,
  operation: () => Promise<T>,
): Promise<T> {
  const maintenance = context.maintenanceScope;
  const run = () =>
    maintenance ? maintenance.run(() => maintenance.track(operation())) : operation();
  return context.runInCapturedSchemaScope ? context.runInCapturedSchemaScope(run) : run();
}

export function runWithEonStateWorkerStore<T>(
  store: Store,
  context: EonStateWorkerContext,
  operation: (scope: Pick<Store, "execute">) => Promise<T>,
  assertCurrent?: (commandType?: PropertyKey) => void,
  createAdmission?: SqliteWorkerAdmissionFactory,
  signal?: AbortSignal,
): Promise<T> {
  const { admission } = context;
  const actor = getSqliteWorkerActorIdentity(store);
  return runSqliteWorkerStoreOperation<EonStateWorkerOperations, T>(
    store,
    (scope) =>
      operation(
        signal
          ? {
              execute: (command, options) =>
                scope.execute(command, {
                  ...options,
                  signal: options?.signal ? AbortSignal.any([signal, options.signal]) : signal,
                }),
            }
          : scope,
      ),
    context,
    (commandType) => {
      admission.assertCurrent();
      assertEonStateWorkerActorPath(actor);
      assertCurrent?.(commandType);
    },
    createAdmission,
  );
}

export function assertEonStateWorkerSchemaContext(context: EonStateWorkerContext): void {
  isExistingEonStateSchema(context.admission.databasePath);
  if (getExistingEonStateSchemaPath() !== context.existingSchemaPath) {
    throw new Error("Shared-state worker schema context does not match its caller");
  }
}

/** Native opening retains its physical admission, not an individual command's authority. */
export function captureEonStateWorkerOpeningGuard(context: EonStateWorkerContext) {
  const databaseAdmission = context.admission;
  const identity = databaseAdmission.identity;
  let captured: (() => void) | undefined = AsyncLocalStorage.bind(() =>
    databaseAdmission.assertCurrent(),
  );
  const assertCurrent = () => {
    if (!captured) {
      throw new Error("Shared-state worker opening admission is closed");
    }
    captured();
  };
  return {
    assertCurrent,
    createAdmission: (): ReturnType<SqliteWorkerAdmissionFactory> => {
      let granted = false;
      return {
        nativeLocations: [databaseAdmission.databasePath],
        databaseIdentity: {
          databasePath: databaseAdmission.databasePath,
          key: identity.key,
          birthtime: identity.birthtime,
        },
        admission: createSqliteWorkerOperationAdmission((request, grant) => {
          if (granted || request.stage !== "open") {
            throw new Error("Shared-state worker open admission requested out of order");
          }
          assertCurrent();
          if (!grant()) {
            throw new Error("Shared-state worker open admission expired");
          }
          granted = true;
        }),
      };
    },
    async run<T>(open: () => Promise<T>): Promise<T> {
      try {
        return await open();
      } finally {
        captured = undefined;
      }
    },
  };
}
