import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { materializeErrorStack } from "../infra/error-graph-internal.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { withSqliteIntegrityWorkerScope } from "../infra/sqlite-integrity-worker.js";
import { throwSqliteLifecycleErrors } from "../infra/sqlite-lifecycle-errors.js";
import {
  AGENT_DATABASE_MAINTENANCE_LEASE,
  assertNoEonAgentDatabaseLeases,
  runWithAgentDatabaseMaintenanceAuthority,
} from "./eon-agent-db-lease.js";
import { closeEonAgentDatabasesAsync } from "./eon-agent-db-lifecycle.js";
import { clearEonAgentDatabaseValidationCache } from "./eon-agent-db-validation-cache.js";
import type { EonStateDatabaseOptions } from "./eon-state-db-contract.js";
import { resolveEonStateSqlitePath } from "./eon-state-db.paths.js";
import { withEonStateLease, type EonStateLeaseContext } from "./eon-state-lease.js";

type MaintenanceScope = {
  databasePath: string;
  owner: EonStateLeaseContext;
  ancestors: readonly MaintenanceScope[];
  active: boolean;
  accepting: boolean;
  pending: Promise<unknown>[];
  ownership: { failure?: { error: unknown } };
};
const activeMaintenance = new AsyncLocalStorage<MaintenanceScope>();

async function runMaintenanceScope<T>(
  databasePath: string,
  owner: EonStateLeaseContext,
  run: (lease: EonStateLeaseContext) => Promise<T>,
  ancestors: readonly MaintenanceScope[] = [],
): Promise<T> {
  const scope: MaintenanceScope = {
    databasePath,
    owner,
    ancestors,
    active: true,
    accepting: true,
    pending: [],
    ownership: ancestors[0]?.ownership ?? {},
  };
  const assertCurrent = (database?: EngineConnection) => {
    if (!scope.active || ancestors.some((parent) => !parent.active)) {
      throw new Error("Agent database maintenance scope is closed");
    }
    if (scope.ownership.failure) {
      throw scope.ownership.failure.error;
    }
    try {
      if (database) {
        owner.assertOwnedInTransaction(database);
      } else {
        owner.assertOwned();
      }
    } catch (error) {
      // One failed ownership observation retires every scope under the same owner.
      materializeErrorStack(error);
      scope.ownership.failure = { error };
      throw error;
    }
  };
  const lease: EonStateLeaseContext = {
    signal: owner.signal,
    assertCurrent,
    assertOwned: assertCurrent,
    assertOwnedInTransaction: assertCurrent,
    holdWriteFence: owner.holdWriteFence,
    ...(owner.renew
      ? {
          renew() {
            assertCurrent();
            if (!scope.accepting) {
              throw new Error("Agent database maintenance admission is closed");
            }
            owner.renew!();
          },
        }
      : {}),
  };
  try {
    return await withSqliteIntegrityWorkerScope(assertCurrent, () =>
      activeMaintenance.run(scope, () =>
        runWithAgentDatabaseMaintenanceAuthority(lease, databasePath, async () => {
          let outcome: { value: T } | { error: unknown };
          try {
            assertCurrent();
            outcome = { value: await run(lease) };
          } catch (error) {
            outcome = { error };
          }
          scope.accepting = false;
          const errors: unknown[] = "error" in outcome ? [outcome.error] : [];
          let joined = 0;
          while (joined < scope.pending.length) {
            const admitted = scope.pending.slice(joined);
            joined += admitted.length;
            for (const result of await Promise.allSettled(admitted)) {
              if (result.status === "rejected" && !errors.includes(result.reason)) {
                errors.push(result.reason);
              }
            }
          }
          try {
            assertCurrent();
          } catch (error) {
            if (!errors.includes(error)) {
              errors.push(error);
            }
          }
          throwSqliteLifecycleErrors(errors, "Agent maintenance and nested work failed");
          if ("error" in outcome) {
            throw outcome.error;
          }
          return outcome.value;
        }),
      ),
    );
  } finally {
    scope.active = false;
  }
}

/** Retain one real lease through nested Doctor work; serialized selectors grant no authority. */
export function withAgentDatabaseMaintenanceLease<T>(
  options: Pick<EonStateDatabaseOptions, "env"> & {
    schemaPolicy?: "existing";
    leaseMs?: number;
    processBound?: boolean;
  },
  run: (maintenance: EonStateLeaseContext) => Promise<T>,
): Promise<T> {
  const databasePath = path.resolve(resolveEonStateSqlitePath(options.env));
  const active = activeMaintenance.getStore();
  if (active) {
    if (!active.active || !active.accepting) {
      return Promise.reject(new Error("Agent database maintenance admission is closed"));
    }
    if (active.databasePath !== databasePath) {
      return Promise.reject(new Error("Nested agent maintenance cannot switch its state database"));
    }
    const admitted = runMaintenanceScope(databasePath, active.owner, run, [
      ...active.ancestors,
      active,
    ]);
    active.pending.push(admitted);
    void admitted.catch(() => undefined);
    return admitted;
  }
  return withEonStateLease(
    {
      ...AGENT_DATABASE_MAINTENANCE_LEASE,
      database: { scope: "shared", options, schemaPolicy: options.schemaPolicy },
      leaseMs: options.leaseMs ?? 60_000,
      waitMs: 5_000,
      prepareDatabase: true,
      heartbeat: "worker",
      processBound: options.processBound,
      leaseLabel: "agent database maintenance lease",
      operationLabel: "agent.database.maintenance.lease",
    },
    (maintenance) =>
      runMaintenanceScope(databasePath, maintenance, async (lease) => {
        await closeEonAgentDatabasesAsync();
        assertNoEonAgentDatabaseLeases(lease, options);
        clearEonAgentDatabaseValidationCache();
        return run(lease);
      }),
  );
}
