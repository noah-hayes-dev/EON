import { AsyncLocalStorage } from "node:async_hooks";
import { normalizeAgentId } from "@openclaw/normalization-core/agent-id";
import { beginPostgresReadOnlyTransaction } from "../infra/postgres-sync/transaction.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import { SQLITE_IDLE_HANDLE_TTL_MS } from "../infra/sqlite-handle-lifecycle.js";
import { runSqliteReadOperationSync } from "../infra/sqlite-schema-facts.js";
import { createSubsystemLogger } from "../logging/subsystem.js";
import { runInDetachedAsyncContext } from "../shared/detached-async-context.js";
import { resolveGlobalSingleton } from "../shared/global-singleton.js";
import type { EonAgentDatabaseOptions } from "./eon-agent-db-contract.js";
import {
  createEonAgentDatabaseClaim,
  isEonAgentDatabasePathCurrent,
  findEonAgentDatabaseIdentity,
} from "./eon-agent-db-identity.js";
import {
  openEonAgentDatabaseReadOnly,
  readEonAgentDatabase,
  readEonAgentDatabaseSnapshot,
  withFreshEonAgentDatabaseReadOnly,
  type EonAgentDatabaseReadOnlyResult,
  type EonAgentReadOnlyDatabase,
  type EonAgentReadOnlyDatabaseHandle,
} from "./eon-agent-db-readonly-open.js";
import { registerEonAgentDatabaseSyncResource } from "./eon-agent-db-resources.js";
import { assertAgentDatabaseTerminalOpenAllowed } from "./eon-agent-db-terminal.js";
import {
  adoptEonAgentDatabaseValidation,
  getEonAgentDatabaseValidation,
  type EonAgentDatabaseReadValidation,
} from "./eon-agent-db-validation-cache.js";
import { describeAgentDatabaseValidationMismatch } from "./eon-agent-db-validation-facts.js";
import { observeEonDatabaseMaintenanceResource } from "./eon-state-db-async-lifecycle.js";

export type EonAgentDatabaseReadOnlyBehavior = {
  allowExtension?: boolean;
  /** Consume admission and read kernels in one synchronous deferred transaction. */
  snapshot?: boolean;
};

type ReadTarget = EonAgentDatabaseOptions & { agentId: string; path: string };
type ReadScopeTarget = {
  agentId: string;
  path: string;
  validation?: EonAgentDatabaseReadValidation;
  assertSourceCurrent?: () => void;
};
type SnapshotHold = { database?: EonAgentReadOnlyDatabaseHandle; end?: () => void };
const readOnlyScope = resolveGlobalSingleton(
  Symbol.for("openclaw.agentDatabaseReadOnlyScopeStorage"),
  () =>
    new AsyncLocalStorage<{
      scope: EonAgentDatabaseReadOnlyScope;
      target: ReadScopeTarget;
    }>(),
);
const log = createSubsystemLogger("state/agent-db");
type ReadOnlyScopes = {
  paths: Map<string, EonAgentDatabaseReadOnlyScope>;
  active: Set<EonAgentDatabaseReadOnlyScope>;
  unregisterExit?: () => void;
};
const retainedScopes = resolveGlobalSingleton<ReadOnlyScopes>(
  Symbol.for("openclaw.agentDatabaseReadOnlyScopes"),
  () => ({ paths: new Map(), active: new Set() }),
);

/** One logical reader, revoked by its caller, database lifecycle, or idle expiry. */
export class EonAgentDatabaseReadOnlyScope {
  private database?: EonAgentReadOnlyDatabaseHandle;
  private retainedValidation?: EonAgentDatabaseReadValidation;
  private target?: ReadScopeTarget;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private unregisterResource?: () => void;
  private borrowers = 0;
  private snapshotHold?: SnapshotHold;

  constructor(private readonly cached = false) {}

  get hasRetainedConnection(): boolean {
    return this.database !== undefined;
  }

  invalidateProjection(
    databaseIdentity: string,
    invalidate: (database: EngineConnection) => void,
  ): void {
    if (
      this.database &&
      findEonAgentDatabaseIdentity(this.database)?.identity === databaseIdentity
    ) {
      invalidate(this.database.db);
    }
  }

  closeIfIdle(): void {
    if (this.borrowers === 0 && (!this.database?.db.isOpen || !this.database.db.isTransaction)) {
      this.discardConnection();
    }
  }

  close(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.database?.close();
    this.database = undefined;
    this.retainedValidation = undefined;
    this.borrowers = 0;
    if (this.target && retainedScopes.paths.get(this.target.path) === this) {
      retainedScopes.paths.delete(this.target.path);
    }
    // Descendant async contexts retain this object after run returns. Revoke reuse first.
    this.target = undefined;
    this.unregisterResource?.();
    this.unregisterResource = undefined;
    retainedScopes.active.delete(this);
    if (retainedScopes.active.size === 0) {
      retainedScopes.unregisterExit?.();
      retainedScopes.unregisterExit = undefined;
    }
  }

  private discardConnection(): void {
    const target = this.target;
    this.close();
    // Replacing a connection does not end the caller's still-active read scope.
    if (!this.cached) {
      this.target = target;
    }
  }

  private touch(): void {
    if (!this.database) {
      return;
    }
    if (this.idleTimer) {
      this.idleTimer.refresh();
      return;
    }
    this.idleTimer = runInDetachedAsyncContext(() =>
      setTimeout(() => {
        this.idleTimer = undefined;
        try {
          this.closeIfIdle();
        } catch (error) {
          log.warn("Idle agent read-only database cleanup failed", {
            path: this.database?.path,
            error,
          });
        } finally {
          this.touch();
        }
      }, SQLITE_IDLE_HANDLE_TTL_MS),
    );
    this.idleTimer.unref();
  }

  run<T>(target: ReadScopeTarget, operation: () => T): T {
    if (this.target?.agentId !== target.agentId || this.target.path !== target.path) {
      this.close();
    }
    this.target = target;
    return readOnlyScope.run({ scope: this, target }, operation);
  }

  matches(agentId: string, pathname: string): boolean {
    return this.target?.agentId === agentId && this.target.path === pathname;
  }

  private requestTarget(): ReadScopeTarget | undefined {
    const request = readOnlyScope.getStore();
    // Overlapping operations share the connection, but each has its own source and admission.
    // A closed or retargeted scope no longer belongs to its older async context.
    return request?.scope === this && this.matches(request.target.agentId, request.target.path)
      ? request.target
      : this.target;
  }

  /** PostgreSQL reads in one serialized task share a single read-only snapshot. */
  async runInSnapshot<T>(operation: () => Promise<T>): Promise<T> {
    const hold: SnapshotHold = {};
    this.snapshotHold = hold;
    try {
      return await operation();
    } finally {
      this.snapshotHold = undefined;
      this.endSnapshotHold(hold);
    }
  }

  private endSnapshotHold(hold: SnapshotHold): void {
    const { database, end } = hold;
    hold.database = hold.end = undefined;
    if (database) {
      end?.();
      this.releaseBorrow(database);
    }
  }

  private acquire(options: EonAgentDatabaseOptions) {
    const finish = (database: EonAgentReadOnlyDatabaseHandle) => {
      const requestedAgentId = normalizeAgentId(options.agentId);
      if (database.agentId !== requestedAgentId) {
        throw new Error(
          `EON agent database ${database.path} belongs to agent ${database.agentId}; requested agent ${requestedAgentId}.`,
        );
      }
      observeEonDatabaseMaintenanceResource(this.unregisterResource);
      this.touch();
      return { found: true, database } as const;
    };
    if (
      this.database &&
      ((this.retainedValidation &&
        Atomics.load(new Int32Array(this.retainedValidation.valid), 0) !== 1) ||
        !isEonAgentDatabasePathCurrent(this.database))
    ) {
      this.discardConnection();
    }
    if (this.database) {
      assertAgentDatabaseTerminalOpenAllowed(this.database.path);
    }
    if (!this.database) {
      const opened = openEonAgentDatabaseReadOnly(options);
      if (!opened.found) {
        this.discardConnection();
        return opened;
      }
      this.database = opened.database;
      this.target = { ...this.target, agentId: this.database.agentId, path: this.database.path };
      try {
        this.unregisterResource = registerEonAgentDatabaseSyncResource({
          agentId: this.target.agentId,
          path: this.target.path,
          revoke: () => this.close(),
          close: () => this.close(),
        });
        retainedScopes.active.add(this);
        if (this.cached) {
          retainedScopes.paths.set(this.database.path, this);
        }
        retainedScopes.unregisterExit ??= registerProcessExitCleanup(() => {
          for (const scope of retainedScopes.active) {
            scope.close();
          }
        });
      } catch (error) {
        this.discardConnection();
        throw error;
      }
    }
    const database = this.database;
    const validation = this.requestTarget()?.validation;
    if (validation && !adoptEonAgentDatabaseValidation(database, validation)) {
      throw new Error(
        `Session reader validation does not match its current physical owner: ${describeAgentDatabaseValidationMismatch(database, validation)}`,
      );
    }
    // Later requests can carry a successor receipt while this connection still owns the old one.
    this.retainedValidation ??= getEonAgentDatabaseValidation(database);
    // The open owner validates the schema once; runtime reads retain that admission.
    return finish(database);
  }

  private releaseBorrow(database: EonAgentReadOnlyDatabaseHandle): void {
    if (this.database !== database) {
      return;
    }
    this.borrowers--;
    if (this.borrowers === 0 && isPostgresSqlConnection(database.db)) {
      database.db.releaseIdleTransport();
    }
    if (
      this.cached &&
      this.borrowers === 0 &&
      this.database &&
      (!this.database.db.isOpen || this.database.db.isTransaction)
    ) {
      this.discardConnection();
    } else {
      this.touch();
    }
  }

  retain(options: EonAgentDatabaseOptions) {
    this.requestTarget()?.assertSourceCurrent?.();
    const opened =
      this.database?.db.isOpen && this.database.db.isTransaction
        ? openEonAgentDatabaseReadOnly(options)
        : this.acquire(options);
    if (!opened.found) {
      return opened;
    }
    const { database } = opened;
    const shared = database === this.database;
    if (shared) {
      this.borrowers++;
    }
    return {
      found: true,
      database,
      claim: createEonAgentDatabaseClaim(database, () => {
        if (shared) {
          this.releaseBorrow(database);
        } else {
          database.close();
        }
      }),
    } as const;
  }

  read<T>(
    operation: (database: EonAgentReadOnlyDatabase) => T,
    options: EonAgentDatabaseOptions,
    behavior: EonAgentDatabaseReadOnlyBehavior = {},
  ): EonAgentDatabaseReadOnlyResult<T> {
    this.requestTarget()?.assertSourceCurrent?.();
    const hold = this.snapshotHold;
    if (
      this.database?.db.isOpen &&
      this.database.db.isTransaction &&
      hold?.database !== this.database
    ) {
      return withFreshEonAgentDatabaseReadOnly(operation, options, behavior);
    }
    const opened = this.acquire(options);
    if (!opened.found) {
      return opened;
    }
    const { database } = opened;
    this.borrowers++;
    try {
      if (hold && hold.database !== database && isPostgresSqlConnection(database.db)) {
        // First read of the task, or admission replaced the held connection.
        this.endSnapshotHold(hold);
        hold.end = beginPostgresReadOnlyTransaction(database.db);
        hold.database = database;
        this.borrowers++;
      }
      return behavior.snapshot
        ? readEonAgentDatabaseSnapshot(database, operation)
        : runSqliteReadOperationSync(database.db, () =>
            readEonAgentDatabase(database, operation),
          );
    } catch (error) {
      if (hold?.database === database) {
        // A failed statement aborts the transaction; the next read opens a fresh snapshot.
        this.endSnapshotHold(hold);
      }
      if (this.cached && this.borrowers === 1) {
        this.discardConnection();
      }
      throw error;
    } finally {
      this.releaseBorrow(database);
    }
  }
}

function cachedScope(options: ReadTarget): EonAgentDatabaseReadOnlyScope {
  let scope = retainedScopes.paths.get(options.path);
  if (!scope) {
    scope = new EonAgentDatabaseReadOnlyScope(true);
    scope.run(options, () => {});
    retainedScopes.paths.set(options.path, scope);
  }
  return scope;
}

/** Committed worker receipts invalidate projections on retained readers without running SQL. */
export function invalidateEonAgentReadOnlyProjections(
  databaseIdentity: string,
  invalidate: (database: EngineConnection) => void,
): void {
  for (const scope of retainedScopes.active) {
    scope.invalidateProjection(databaseIdentity, invalidate);
  }
}

/** Writable admission retires an idle reader before opening the same physical file. */
export function closeIdleEonAgentDatabaseReadOnly(pathname: string): void {
  retainedScopes.paths.get(pathname)?.closeIfIdle();
}

/** A caller's matching explicit read scope owns its connection even beside a process-held writer. */
export function getMatchingEonAgentDatabaseReadOnlyScope(
  agentId: string,
  pathname: string,
): EonAgentDatabaseReadOnlyScope | undefined {
  const scope = readOnlyScope.getStore()?.scope;
  return scope?.matches(agentId, pathname) ? scope : undefined;
}

export function retainCachedEonAgentDatabaseReadOnly(options: ReadTarget) {
  return (
    getMatchingEonAgentDatabaseReadOnlyScope(options.agentId, options.path) ??
    cachedScope(options)
  ).retain(options);
}

/** PostgreSQL reads through the caller's read scope share one snapshot until `operation` settles. */
export function runInScopedEonAgentReadSnapshot<T>(operation: () => Promise<T>): Promise<T> {
  return readOnlyScope.getStore()?.scope.runInSnapshot(operation) ?? operation();
}

/** Reuse the caller's matching read scope, or this thread's idle-expiring reader. */
export function withScopedEonAgentDatabaseReadOnly<T>(
  operation: (database: EonAgentReadOnlyDatabase) => T,
  options: ReadTarget,
  behavior: EonAgentDatabaseReadOnlyBehavior = {},
): EonAgentDatabaseReadOnlyResult<T> {
  if (behavior.allowExtension) {
    return withFreshEonAgentDatabaseReadOnly(operation, options, behavior);
  }
  return (
    getMatchingEonAgentDatabaseReadOnlyScope(options.agentId, options.path) ??
    cachedScope(options)
  ).read(operation, options, behavior);
}
