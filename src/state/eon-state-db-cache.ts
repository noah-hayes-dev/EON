import {
  assertStateDatabaseAccessAllowed,
  assertStateDatabaseReadAllowed,
  type PreparedStateDatabaseReadAccess,
} from "../infra/gateway-state-owner.js";
import { registerNodeSqliteKyselyQueryErrorHandler } from "../infra/kysely-sync-cache-state.js";
import { registerProcessExitCleanup } from "../infra/process-exit-cleanup.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import {
  observeSqliteDatabaseAdmissionLocation,
  retireSqliteDatabaseDescriptorCustody,
} from "../infra/sqlite-database-admission.js";
import { isSqliteCorruptionError } from "../infra/sqlite-error-diagnostics.js";
import { throwSqliteLifecycleErrors } from "../infra/sqlite-lifecycle-errors.js";
import { createSqliteTerminalOpenLatch } from "../infra/sqlite-terminal-open-latch.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { readGlobalSingleton, resolveGlobalSingleton } from "../shared/global-singleton.js";
import { EonQuarantineReadCleanupError } from "./eon-quarantine-error.js";
import { readEonDatabaseQuarantineFailure } from "./eon-quarantine-store.js";
import {
  createEonStateDatabaseAsyncLifecycle,
  getEonDatabaseMaintenanceScope,
  isEonDatabaseMaintenanceResourceOwned,
  observeEonDatabaseMaintenanceResource,
  type EonStateDatabaseReadAdmission,
} from "./eon-state-db-async-lifecycle.js";
import {
  assertStateDatabaseBorrowersReleased,
  createStateDatabaseRetainer,
  joinStateDatabaseBorrowersReleased,
  type StateDatabaseBorrowers,
} from "./eon-state-db-borrow.js";
import { createStateDatabaseCacheAdmission } from "./eon-state-db-cache.admission.js";
import { createStateDatabaseIdleRetirement } from "./eon-state-db-cache.idle.js";
import type { StateDatabaseLifecycle } from "./eon-state-db-cache.types.js";
import { createStateDatabaseWalOwner } from "./eon-state-db-cache.wal.js";
import {
  STATE_DATABASE_LIFECYCLE_KEY,
  type EonStateDatabase,
  type EonStateDatabaseCloseOptions,
  type EonStateDatabaseLifecycleEvent,
  type StateDatabaseHandle,
} from "./eon-state-db-contract.js";
import {
  closeStateDatabaseHandle,
  readTrackedStateDatabaseIdentity,
} from "./eon-state-db-handle.js";
import { invalidateEonStateRuntimeIntegrity } from "./eon-state-db-integrity-admission.js";
import { retainSqliteDatabaseRemovalExclusion } from "./eon-state-db-removal-exclusion.js";
import { assertExistingEonStateSchemaCacheAdmission } from "./eon-state-db-schema-policy.js";
import { eonStateSnapshotOwners } from "./eon-state-db-snapshot-owner.js";
import { resolveDatabasePath } from "./eon-state-db.paths.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";

const stateDatabaseLifecycle = resolveGlobalSingleton<StateDatabaseLifecycle>(
  STATE_DATABASE_LIFECYCLE_KEY,
  () => ({
    cachedDatabases: new Map<string, EonStateDatabase>(),
    retainedDatabaseHandles: new Map<EngineConnection, StateDatabaseHandle>(),
    idleTimers: new WeakMap(),
    idleReferences: new WeakMap(),
    unregisterRetainedExitClose: undefined,
    databaseIdentities: new WeakMap<EngineConnection, DatabasePathIdentity>(),
    borrowers: new WeakMap<EngineConnection, StateDatabaseBorrowers>(),
    databaseLifecycleListeners: new Set<(event: EonStateDatabaseLifecycleEvent) => void>(),
    terminalOpenLatch: createSqliteTerminalOpenLatch({
      closeByPath: (pathname, error) => cacheAdmission.closeTerminalFailure(pathname, error),
    }),
    asyncResources: createEonStateDatabaseAsyncLifecycle(),
  }),
  () => closeEonStateDatabaseAsync(),
  "shared-state",
);
const {
  cachedDatabases,
  retainedDatabaseHandles,
  idleTimers,
  idleReferences,
  databaseIdentities,
  borrowers,
  databaseLifecycleListeners,
  terminalOpenLatch,
  asyncResources,
} = stateDatabaseLifecycle;

const { touch: touchStateDatabase, retain: retainEonStateDatabaseForIdle } =
  createStateDatabaseIdleRetirement(stateDatabaseLifecycle, retireEonStateDatabaseHandle);
const {
  register: registerStateDatabaseWalAdmission,
  readHealth: readEonStateWalHealth,
  ownRetirement: ownStateDatabaseRetirement,
  stop: stopEonStateDatabaseMaintenance,
} = createStateDatabaseWalOwner(
  stateDatabaseLifecycle,
  retainEonStateDatabaseForIdle,
  requireEonStateDatabaseIdentity,
);
export { readEonStateWalHealth, retainEonStateDatabaseForIdle };

function notifyEonStateDatabaseLifecycle(event: EonStateDatabaseLifecycleEvent): void {
  const notification =
    event.kind === "open-error"
      ? { ...event, identity: event.identity ?? asyncResources.knownIdentity(event.path) }
      : event;
  for (const listener of databaseLifecycleListeners) {
    listener(notification);
  }
}

function notifyEonStateDatabaseClosed(database: StateDatabaseHandle): void {
  notifyEonStateDatabaseLifecycle({
    kind: "closed",
    path: database.path,
    identity: requireEonStateDatabaseIdentity(database),
  });
}

export function requireEonStateDatabaseIdentity(
  database: Pick<StateDatabaseHandle, "db">,
): DatabasePathIdentity {
  const identity = databaseIdentities.get(database.db);
  if (!identity) {
    throw new Error("Published shared-state owner has no recorded database identity");
  }
  return identity;
}

const cacheAdmission = createStateDatabaseCacheAdmission({
  cachedDatabases,
  evict: evictCachedEonStateDatabase,
  invalidate: (pathname) => asyncResources.invalidate(pathname),
  notifyTerminalFailure: (pathname, error) =>
    notifyEonStateDatabaseLifecycle({
      kind: "terminal-failure",
      path: pathname,
      error,
      identity: asyncResources.knownIdentity(pathname),
    }),
});

export function registerEonStateDatabaseLifecycleListener(
  listener: (event: EonStateDatabaseLifecycleEvent) => void,
): () => void {
  databaseLifecycleListeners.add(listener);
  for (const database of cachedDatabases.values()) {
    if (database.db.isOpen) {
      listener({
        kind: "opened",
        database,
        identity: requireEonStateDatabaseIdentity(database),
      });
    }
  }
  return () => databaseLifecycleListeners.delete(listener);
}

/** Invalidate path-scoped projections on non-open database lifecycle events. */
export function registerEonStatePathCacheInvalidation<Key, Value extends { path: string }>(
  cache: Map<Key, Value>,
): () => void {
  return registerEonStateDatabaseLifecycleListener((event) => {
    if (event.kind !== "opened") {
      for (const [key, value] of cache) {
        if (value.path === (event.identity?.canonicalPath ?? event.path)) {
          cache.delete(key);
        }
      }
    }
  });
}

function retainStateDatabaseClose(database: StateDatabaseHandle): void {
  retainedDatabaseHandles.set(database.db, database);
  stateDatabaseLifecycle.unregisterRetainedExitClose ??= registerProcessExitCleanup(
    closeEonStateDatabase,
  );
}

function ownMaintenanceStateDatabaseHandle(database: StateDatabaseHandle): void {
  getEonDatabaseMaintenanceScope()?.own(database.db, "shared-handles", async () => {
    const closingScope = getEonDatabaseMaintenanceScope();
    if (!closingScope || !isEonDatabaseMaintenanceResourceOwned(database.db, closingScope)) {
      return;
    }
    if (
      cachedDatabases.get(database.path) === database ||
      retainedDatabaseHandles.get(database.db) === database
    ) {
      await database.walMaintenance?.stop();
      if (
        isEonDatabaseMaintenanceResourceOwned(database.db, closingScope) &&
        (cachedDatabases.get(database.path) === database ||
          retainedDatabaseHandles.get(database.db) === database)
      ) {
        retireEonStateDatabaseHandle(database, false);
      }
    }
  });
}

function closeUnpublishedEonStateDatabaseHandle(database: StateDatabaseHandle): unknown[] {
  const errors = closeEonStateDatabaseHandle(database);
  if (retainedDatabaseHandles.get(database.db) === database) {
    ownMaintenanceStateDatabaseHandle(database);
  }
  return errors;
}

/** Retain one exact canonical native owner; only the final reference retires its handle. */
export const {
  retain: retainEonStateDatabase,
  borrowForRead: borrowEonStateDatabaseForAsyncRead,
  retainForIndependentRead: retainEonStateDatabaseForIndependentRead,
} = createStateDatabaseRetainer(stateDatabaseLifecycle, {
  assertOpen(pathname, ownership, access) {
    assertEonStateDatabaseOpenAllowed(pathname, ownership, access);
    assertExistingEonStateSchemaCacheAdmission(pathname, stateDatabaseLifecycle);
  },
  capture: (pathname) => asyncResources.capture(pathname),
  retire: retireEonStateDatabaseHandle,
  retainFailed: retainStateDatabaseClose,
  ownRetirement: ownStateDatabaseRetirement,
  touch: touchStateDatabase,
});

/** Close both physical-handle owners while retaining every cleanup failure. */
function closeEonStateDatabaseHandle(
  database: StateDatabaseHandle,
  options?: Parameters<EonStateDatabase["walMaintenance"]["close"]>[0],
): unknown[] {
  clearTimeout(idleTimers.get(database.db));
  idleTimers.delete(database.db);
  try {
    assertStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path);
  } catch (error) {
    const owner = borrowers.get(database.db);
    if (owner) {
      owner.retiring = true;
      // Deferred native cleanup keeps this exact request, not the last read pin's scope.
      owner.retirement = {
        ordinary: true,
        isCurrent: () => true,
        retire: () => {
          throwSqliteLifecycleErrors(
            closeEonStateDatabaseHandle(database, options),
            `EON state database cleanup failed for ${database.path}.`,
          );
          owner.cleanupComplete = true;
          borrowers.delete(database.db);
        },
      };
    }
    retainStateDatabaseClose(database);
    return [error];
  }
  idleReferences.delete(database.db);
  eonStateSnapshotOwners.release(database.db);
  const { errors, cleanupPending } = closeStateDatabaseHandle(database, options);
  if (database.db.isOpen || cleanupPending) {
    retainStateDatabaseClose(database);
  } else {
    retainedDatabaseHandles.delete(database.db);
  }
  // A failed native close retains physical custody, never a successful cache hit.
  if (cachedDatabases.get(database.path)?.db === database.db) {
    cachedDatabases.delete(database.path);
  }
  if (retainedDatabaseHandles.size === 0) {
    stateDatabaseLifecycle.unregisterRetainedExitClose?.();
    stateDatabaseLifecycle.unregisterRetainedExitClose = undefined;
  }
  return errors;
}

function evictCachedEonStateDatabase(database: EonStateDatabase): boolean {
  if (!isPostgresSqlConnection(database.db)) {
    invalidateEonStateRuntimeIntegrity(database.db);
  }
  if (cachedDatabases.get(database.path) !== database) {
    return false;
  }
  // Remove ownership before cleanup. A poisoned native handle can reject close,
  // but it must never remain discoverable as the process-wide shared handle.
  asyncResources.invalidate(database.path);
  cachedDatabases.delete(database.path);
  notifyEonStateDatabaseClosed(database);
  // A poisoned cache owner is not the database lifecycle owner. PASSIVE avoids
  // waiting on readers or resetting recovery frames another connection needs.
  closeEonStateDatabaseHandle(database, { checkpointMode: "PASSIVE" });
  return true;
}

/** Evict an exact cached shared-state owner after a proven corruption read. */
function evictEonStateDatabaseAfterCorruption(
  database: EonStateDatabase,
  error: unknown,
): boolean {
  return isSqliteCorruptionError(error) && evictCachedEonStateDatabase(database);
}

/** Publish a fully opened handle and bind query corruption to its exact cache owner. */
function publishEonStateDatabase(
  database: EonStateDatabase,
  env: NodeJS.ProcessEnv,
): EonStateDatabase {
  const { db, path: pathname } = database;
  const { identity, admission } = asyncResources.publish(pathname);
  // Lifecycle settlement retains this projection after native disposal clears its identity.
  databaseIdentities.set(db, readTrackedStateDatabaseIdentity(db) ?? identity);
  cachedDatabases.set(pathname, database);
  registerStateDatabaseWalAdmission(database, identity, admission, env);
  touchStateDatabase(database);
  eonStateSnapshotOwners.register(database, () => cachedDatabases.get(pathname));
  ownMaintenanceStateDatabaseHandle(database);
  notifyEonStateDatabaseLifecycle({ kind: "opened", database, identity });
  if (!isPostgresSqlConnection(db)) {
    registerNodeSqliteKyselyQueryErrorHandler(db, (error) => {
      // Write transactions own rollback and evict at their outer boundary.
      if (!db.isTransaction && isSqliteCorruptionError(error)) {
        evictCachedEonStateDatabase(database);
      }
    });
  }
  terminalOpenLatch.clear(pathname);
  return database;
}

/** Looking up an admitted handle does not consume schema or row facts. */
function getCachedEonStateDatabase(
  pathname: string,
  options?: { readOnly: true },
): EonStateDatabase | undefined {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const runtimeFailure = terminalOpenLatch.get(resolvedPath);
  if (runtimeFailure) {
    throw runtimeFailure;
  }
  const database = readCachedEonStateDatabase(resolvedPath, options?.readOnly === true);
  if (database) {
    touchStateDatabase(database);
  }
  return database;
}

function readCachedEonStateDatabase(
  resolvedPath: string,
  readOnly: boolean,
): EonStateDatabase | undefined {
  const maintenance = getEonDatabaseMaintenanceScope();
  if (readOnly) {
    maintenance?.assertReadAdmission();
  } else {
    maintenance?.assertAdmission();
  }
  assertExistingEonStateSchemaCacheAdmission(resolvedPath, stateDatabaseLifecycle);
  const database = cachedDatabases.get(resolvedPath);
  if (database && borrowers.get(database.db)?.retiring) {
    throw new Error(`EON state database native borrower cleanup is pending: ${resolvedPath}`);
  }
  return database;
}

/** Fact checks retain admission, not idle handles; native transactions expose staged facts. */
export function prepareEonStateCachedRead(pathname: string) {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  getCachedEonStateDatabase(resolvedPath, { readOnly: true });
  // Terminal failures invalidate this admission before closing the native owner.
  const admission = asyncResources.capture(resolvedPath);
  return () => {
    admission.assertCurrent();
    return readCachedEonStateDatabase(resolvedPath, true);
  };
}

/** Keep the admitted revision live while a synchronous reader consumes its row facts. */
function withCachedEonStateDatabase<T>(
  pathname: string,
  options: { readOnly: true } | undefined,
  operation: (database: EonStateDatabase) => T,
): T | undefined {
  const database = getCachedEonStateDatabase(pathname, options);
  return database && cacheAdmission.read(database, operation);
}

function getEonStateDatabaseIfOpenAtPath(pathname: string): EonStateDatabase | undefined {
  const cached = getCachedEonStateDatabase(pathname);
  observeEonDatabaseMaintenanceResource(cached?.db.isOpen ? cached.db : undefined);
  return cached?.db.isOpen ? cached : undefined;
}

/** Remove a closed cached owner while fresh-open access is held. */
function closeStaleCachedEonStateDatabase(database: EonStateDatabase): void {
  if (cachedDatabases.get(database.path) !== database) {
    return;
  }
  asyncResources.invalidate(database.path);
  const errors = closeEonStateDatabaseHandle(database);
  notifyEonStateDatabaseClosed(database);
  throwSqliteLifecycleErrors(
    errors,
    `Stale EON state database cleanup failed for ${database.path}.`,
  );
}

/** Latch integrity refusals so later opens fail without rescanning. */
export function recordEonStateDatabaseOpenFailure(pathname: string, error: Error): void {
  terminalOpenLatch.record(resolveDatabasePath({ path: pathname }), error);
}

/** Clear a terminal open failure after doctor rewrites the database file. */
export function clearEonStateDatabaseOpenFailure(pathname: string): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  terminalOpenLatch.clear(resolvedPath);
  asyncResources.invalidate(resolvedPath);
  notifyEonStateDatabaseLifecycle({
    kind: "failure-cleared",
    path: resolvedPath,
    identity: asyncResources.knownIdentity(resolvedPath),
  });
}

/** Validate the canonical terminal fact before acquiring a domain-operation lease. */
export async function getEonStateDatabaseTerminalFailureAsync(
  context: EonStateWorkerContext,
  signal?: AbortSignal,
): Promise<Error | undefined> {
  context.admission.assertCurrent();
  signal?.throwIfAborted();
  return terminalOpenLatch.get(context.admission.databasePath);
}

/** Reject shared-state access after a process-local terminal failure. */
function assertEonStateDatabaseOpenAllowed(
  pathname: string,
  ownership?: "cached-read",
  access?: PreparedStateDatabaseReadAccess,
): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const assertAllowed =
    ownership === "cached-read" ? assertStateDatabaseReadAllowed : assertStateDatabaseAccessAllowed;
  if (ownership === "cached-read" && access) {
    access.assertReadAllowed();
  } else {
    assertAllowed(pathname);
  }
  const { identity } = asyncResources.capture(resolvedPath);
  const terminalFailure = terminalOpenLatch.get(resolvedPath);
  if (terminalFailure) {
    throw terminalFailure;
  }
  for (const database of retainedDatabaseHandles.values()) {
    if (
      borrowers.get(database.db)?.retiring &&
      (database.path === resolvedPath || databaseIdentities.get(database.db)?.key === identity.key)
    ) {
      throw new Error(`EON state database native borrower cleanup is pending: ${pathname}`);
    }
  }
}

function recordEonStateDatabaseLifecycleOpenError(pathname: string, error: unknown): void {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  notifyEonStateDatabaseLifecycle({ kind: "open-error", path: resolvedPath, error });
}

function assertEonStateDatabaseFreshOpenAllowedAtPath(
  pathname: string,
  env: NodeJS.ProcessEnv,
  onNativeCleanupFailure?: (error: EonQuarantineReadCleanupError) => void,
  refreshQuarantineIdentity?: true,
): void {
  assertEonStateDatabaseOpenAllowed(pathname);
  let quarantineFailure: Error | undefined;
  try {
    const options = { env, refreshIdentity: refreshQuarantineIdentity };
    quarantineFailure = readEonDatabaseQuarantineFailure("state", pathname, options);
  } catch (error) {
    if (!(error instanceof EonQuarantineReadCleanupError)) {
      throw error;
    }
    onNativeCleanupFailure?.(error);
  }
  if (quarantineFailure?.cause instanceof EonQuarantineReadCleanupError) {
    onNativeCleanupFailure?.(quarantineFailure.cause);
  }
  if (quarantineFailure) {
    // Revoke owners without a process-local latch that could outlive the durable decision.
    cacheAdmission.closeTerminalFailure(pathname, quarantineFailure);
    throw quarantineFailure;
  }
}

/** SQLite owns checkpoint exclusion; retirement joins the actual native handle. */
function retireEonStateDatabaseHandle(
  database: StateDatabaseHandle,
  retireAdmission = true,
  options?: EonStateDatabaseCloseOptions,
): void {
  // Retained native custody permits disposal after the caller loses admission.
  assertStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path);
  const borrowedOwner = borrowers.get(database.db);
  try {
    const wasCached = cachedDatabases.get(database.path)?.db === database.db;
    if (retireAdmission) {
      asyncResources.invalidate(database.path);
    }
    const errors = closeEonStateDatabaseHandle(database, options);
    if (wasCached && retireAdmission) {
      try {
        notifyEonStateDatabaseClosed(database);
      } catch (error) {
        errors.push(error);
      }
    }
    throwSqliteLifecycleErrors(
      errors,
      `EON state database cleanup failed for ${database.path}.`,
    );
  } catch (error) {
    if (borrowedOwner) {
      retainStateDatabaseClose(database);
    }
    throw error;
  }
  if (borrowedOwner) {
    borrowedOwner.cleanupComplete = true;
    borrowers.delete(database.db);
  }
}

/** Cached and disposal-only handles at one path or physical identity; all handles without one. */
function stateDatabaseHandlesAt(pathname?: string, identity?: DatabasePathIdentity) {
  return [...new Set([...retainedDatabaseHandles.values(), ...cachedDatabases.values()])].filter(
    (database) =>
      pathname === undefined ||
      database.path === pathname ||
      (identity !== undefined && databaseIdentities.get(database.db)?.key === identity.key),
  );
}

/** Close cached and disposal-only handles, preserving independent cleanup failures. */
function retireEonStateDatabaseHandles(
  pathname?: string,
  options?: EonStateDatabaseCloseOptions,
  identity?: DatabasePathIdentity,
): boolean {
  const databases = stateDatabaseHandlesAt(pathname, identity);
  const errors: unknown[] = [];
  for (const database of databases) {
    try {
      retireEonStateDatabaseHandle(database, true, options);
    } catch (error) {
      errors.push(error);
    }
  }
  throwSqliteLifecycleErrors(errors, "EON state database cleanup failed.");
  return databases.length > 0;
}

export function closeEonStateDatabaseByPath(
  pathname: string,
  options?: EonStateDatabaseCloseOptions,
): boolean {
  return retireEonStateDatabaseHandles(
    resolveDatabasePath({ path: pathname }),
    options,
    asyncResources.identity(pathname),
  );
}

/** Seal after final release unless a read still borrows a handle; the next owner validates. */
export function sealEonStateDatabaseByPath(pathname: string): boolean {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  const identity = asyncResources.identity(pathname);
  if (
    stateDatabaseHandlesAt(resolvedPath, identity).some(
      (database) => borrowers.get(database.db)?.references.size,
    )
  ) {
    return false;
  }
  return retireEonStateDatabaseHandles(resolvedPath, undefined, identity);
}

export function closeEonStateDatabase(options?: EonStateDatabaseCloseOptions): void {
  retireEonStateDatabaseHandles(undefined, options);
}

/** Register a resource owner before it can admit any shared-state worker opens. */
export const registerEonStateDatabaseAsyncResource = asyncResources.register;

/** Close the admitted file or its canonical path, retaining first-creation identity getters. */
export function registerEonStatePathAsyncResource(
  admission: Pick<EonStateDatabaseReadAdmission, "identity">,
  close: () => Promise<void>,
): () => void {
  return registerEonStateDatabaseAsyncResource({
    close(identity) {
      if (
        !identity ||
        identity.key === admission.identity.key ||
        identity.canonicalPath === admission.identity.canonicalPath
      ) {
        return close();
      }
      return Promise.resolve();
    },
  });
}

/** Capture the canonical read generation before any asynchronous worker admission. */
export const captureEonStateDatabaseReadAdmission = asyncResources.capture;

export const captureEonStateIntegrityAdmission = asyncResources.integrity;

/** Bind worker-created storage to its captured admission without publishing a native handle. */
export function publishEonStateDatabaseWorkerAdmission(
  admission: EonStateDatabaseReadAdmission,
  preparedIdentity?: DatabasePathIdentity,
  createdIdentity?: DatabasePathIdentity,
): void {
  if (preparedIdentity) {
    admission.assertCurrent();
  }
  asyncResources.publish(admission.databasePath, preparedIdentity, createdIdentity);
  admission.assertCurrent();
  observeSqliteDatabaseAdmissionLocation(admission.databasePath, admission.identity);
}

/** Drain worker resources before native checkpoint/close at one exact path. */
export function closeEonStateDatabaseByPathAsync(
  pathname: string,
  options?: EonStateDatabaseCloseOptions,
): Promise<boolean> {
  const resolvedPath = resolveDatabasePath({ path: pathname });
  return asyncResources.close(resolvedPath, async (identity) => {
    await stopEonStateDatabaseMaintenance(resolvedPath, identity);
    return retireEonStateDatabaseHandles(resolvedPath, options, identity);
  });
}

/**
 * Drain worker-held connections at one path while its native owner stays open.
 * In WAL mode every idle connection holds a shared lock, so native exclusion needs this.
 */
export function closeEonStateDatabaseWorkersByPathAsync(pathname: string): Promise<boolean> {
  return asyncResources.close(resolveDatabasePath({ path: pathname }), () => false);
}

/** Orderly lifecycle close; synchronous close remains native/exit cleanup only. */
export async function closeEonStateDatabaseAsync(
  options?: EonStateDatabaseCloseOptions,
): Promise<void> {
  await asyncResources.close(undefined, async () => {
    await stopEonStateDatabaseMaintenance();
    return retireEonStateDatabaseHandles(undefined, options);
  });
}

/** The Gateway stop owner joins admitted native reads before mandatory custody retirement. */
export async function joinEonStateDatabaseBorrowers(): Promise<void> {
  await Promise.all(
    stateDatabaseHandlesAt().map((database) =>
      joinStateDatabaseBorrowersReleased(borrowers.get(database.db), database.path),
    ),
  );
}

/** Join native consumers and identity descriptors before transferring store custody. */
export async function releaseEonStateDatabaseCustody(): Promise<void> {
  await closeEonStateDatabaseAsync();
  retireSqliteDatabaseDescriptorCustody();
}

export function isEonStateDatabaseOpen(pathname?: string): boolean {
  if (pathname !== undefined) {
    return cachedDatabases.get(resolveDatabasePath({ path: pathname }))?.db.isOpen === true;
  }
  return Array.from(cachedDatabases.values()).some((database) => database.db.isOpen);
}

/**
 * Close shared state handles and clear terminal failure latches for test isolation.
 * Worker retirement continues after return; await closeEonStateDatabaseAsync()
 * before raw SQLite or file access to a database that workers have used.
 */
export function closeEonStateDatabaseForTest(): void {
  closeEonStateDatabase();
  terminalOpenLatch.clearAll();
}

/**
 * Owners that register with this cache must serve only the published lifecycle.
 * Every runtime chunk shares that lifecycle; only a retired module generation
 * (a re-evaluated test graph whose detached work outlived its file) can differ.
 */
export function assertPublishedEonStateDatabaseLifecycle(): void {
  if (readGlobalSingleton(STATE_DATABASE_LIFECYCLE_KEY) !== stateDatabaseLifecycle) {
    throw new Error(
      "EON state database lifecycle is retired; its owners cannot serve the published lifecycle",
    );
  }
}

/** Process-wide owner for cached shared-state handles and terminal open failures. */
export const eonStateDatabaseCache = {
  assertEonStateDatabaseFreshOpenAllowedAtPath,
  assertEonStateDatabaseOpenAllowed,
  clearEonStateDatabaseOpenFailure,
  closeEonStateDatabase,
  closeEonStateDatabaseByPath,
  sealEonStateDatabaseByPath,
  closeEonStateDatabaseForTest,
  closeEonStateDatabaseHandle,
  closeUnpublishedEonStateDatabaseHandle,
  closeStaleCachedEonStateDatabase,
  evictCachedEonStateDatabase,
  evictEonStateDatabaseAfterCorruption,
  getCachedEonStateDatabase,
  // Identity only: re-enter retained transaction custody before ordinary access admission.
  peekEonStateDatabaseConnection: (pathname: string): EngineConnection | undefined =>
    cachedDatabases.get(resolveDatabasePath({ path: pathname }))?.db,
  withCachedEonStateDatabase,
  getEonStateDatabaseRecordedFailure: terminalOpenLatch.peek,
  getEonStateDatabaseIfOpenAtPath,
  getKnownEonStateDatabaseIdentity: asyncResources.knownIdentity,
  isEonStateDatabaseOpen,
  /** Only the exact published, open owner carries canonical schema readiness. */
  isEonStateDatabaseSchemaReady: (database: EonStateDatabase): boolean =>
    cachedDatabases.get(database.path) === database && database.db.isOpen,
  publishEonStateDatabase,
  recordEonStateDatabaseOpenFailure,
  recordEonStateDatabaseLifecycleOpenError,
  async reconcileFailedWorkerAdmission(
    admission: EonStateDatabaseReadAdmission,
  ): Promise<void> {
    await asyncResources.retireChangedAdmission(admission);
    admission.assertCurrent();
  },
  touchStateDatabase,
};

/** Offline removal drains local work and refuses an active native SQLite owner. */
export async function prepareEonStateDatabaseRemoval(
  pathname: string,
  assertOwnerCurrent: () => void,
) {
  const databasePath = resolveDatabasePath({ path: pathname });
  const maintenance = getEonDatabaseMaintenanceScope();
  if (!maintenance?.ownsSchemaMaintenance) {
    throw new Error("State removal requires the installation's maintenance owner");
  }
  maintenance.assertAdmission();
  const releaseAdmission = asyncResources.holdExclusion(databasePath);
  try {
    await closeEonStateDatabaseByPathAsync(databasePath);
    maintenance.assertOwnerCurrent();
    retainSqliteDatabaseRemovalExclusion(databasePath, maintenance);
    maintenance.assertOwnerCurrent();
  } catch (error) {
    releaseAdmission();
    throw error;
  }
  let active = true;
  return {
    assertCurrent() {
      if (!active) {
        throw new Error("State removal admission has been released");
      }
      assertOwnerCurrent();
    },
    release() {
      if (active) {
        active = false;
        releaseAdmission();
      }
    },
  };
}
