import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isMainThread } from "node:worker_threads";
import { openNodeSqliteDatabase, resolveExistingSqliteFileUri } from "../infra/node-sqlite.js";
import type { EngineConnection } from "../infra/sql-connection.js";
import { setSqliteBusyTimeout } from "../infra/sqlite-busy-timeout.js";
import { getOrLoadSqliteDatabaseAdmissionForPath } from "../infra/sqlite-database-admission.js";
import { resolveSqliteInspectionSignal } from "../infra/sqlite-readonly-worker-context.js";
import {
  invalidateSqliteSchemaFacts,
  runSqliteReadOperationSync,
} from "../infra/sqlite-schema-facts.js";
import { openSqliteReadOnlyDatabase } from "../infra/sqlite-snapshot-source.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { agentDatabaseBorrowers as cache } from "./eon-agent-db-borrower.js";
import {
  OPENCLAW_AGENT_SCHEMA_VERSION,
  type EonAgentDatabaseOwnerInspection,
} from "./eon-agent-db-contract.js";
import { agentEngineInput, openAgentEngineStore } from "./eon-agent-db-engine.js";
import { agentSchemaMetadataKey } from "./eon-agent-db-metadata.js";
import {
  assertSupportedAgentSchemaVersion,
  readExistingAgentSchemaMeta,
} from "./eon-agent-db-schema-read.js";
import { OPENCLAW_SQLITE_BUSY_TIMEOUT_MS } from "./eon-state-db-contract.js";
import { tableExists } from "./eon-state-db-schema-helpers.js";

/** Doctor needs the durable owner even if a previous runtime open admitted another ID. */
export async function inspectFreshAgentDatabaseOwner(
  pathname: string,
): Promise<EonAgentDatabaseOwnerInspection> {
  if (!agentEngineInput()) {
    return inspectEonAgentDatabaseOwner(pathname, { revalidateSchema: true });
  }
  const { createAgentSchemaInspectionWorker } =
    await import("./eon-agent-schema-inspection-worker.js");
  await using reader = createAgentSchemaInspectionWorker();
  try {
    const inspection = await reader.inspect({
      pathname,
      supportedVersion: OPENCLAW_AGENT_SCHEMA_VERSION,
      inspectOwnership: true,
    });
    const meta = inspection?.agentSchemaMeta;
    if (
      !inspection ||
      inspection.failure ||
      inspection.reason !== undefined ||
      // Auth rows use the runtime schema; a read-only repair must not migrate it.
      inspection.version < OPENCLAW_AGENT_SCHEMA_VERSION ||
      (inspection.minReader ?? inspection.version) > OPENCLAW_AGENT_SCHEMA_VERSION ||
      meta?.role !== "agent" ||
      !meta.agentId ||
      meta.schemaVersion !== inspection.version
    ) {
      return { status: "unreadable" };
    }
    return { status: "owned", agentId: normalizeAgentId(meta.agentId) };
  } catch {
    resolveSqliteInspectionSignal()?.throwIfAborted();
    return { status: "unreadable" };
  }
}

/** Read a database's durable role and agent owner without mutating it. */
export function inspectEonAgentDatabaseOwner(
  pathname: string,
  options?: { revalidateSchema: true },
): EonAgentDatabaseOwnerInspection {
  if (isMainThread && agentEngineInput()) {
    const metadata = getOrLoadSqliteDatabaseAdmissionForPath(
      pathname,
      agentSchemaMetadataKey,
      () => undefined,
    );
    if (!options?.revalidateSchema && metadata?.role === "agent" && metadata.agentId) {
      return { status: "owned", agentId: normalizeAgentId(metadata.agentId) };
    }
    throw new Error(
      "PostgreSQL agent ownership requires worker preparation before synchronous inspection; use the asynchronous agent database preparation owner.",
    );
  }
  let db: DatabaseSync | undefined;
  let engine: EngineConnection | undefined;
  try {
    // Failed opens retain a disposal-only handle whose agentId is the request,
    // not a verified owner. Only admitted handles can answer from cache.
    const resolvedPath = path.resolve(pathname);
    const opened = cache.databases.get(resolvedPath);
    if (!options?.revalidateSchema && opened?.db.isOpen && !cache.failures.has(resolvedPath)) {
      runSqliteReadOperationSync(opened.db, () =>
        assertSupportedAgentSchemaVersion(opened.db, pathname),
      );
      cache.idleTimers.get(opened.db)?.refresh();
      return { status: "owned", agentId: opened.agentId };
    }
    db = agentEngineInput()
      ? openNodeSqliteDatabase(resolveExistingSqliteFileUri(pathname), {
          timeout: OPENCLAW_SQLITE_BUSY_TIMEOUT_MS,
        })
      : openSqliteReadOnlyDatabase(pathname, { readOnly: true });
    setSqliteBusyTimeout(db, OPENCLAW_SQLITE_BUSY_TIMEOUT_MS);
    if (agentEngineInput()) {
      engine = openAgentEngineStore(db, undefined, pathname, true);
    } else if (options?.revalidateSchema) {
      invalidateSqliteSchemaFacts(db);
      if (tableExists(db, "eon_engine_anchor")) {
        // An anchor under a SQLite selection is not an ownerless legacy database.
        return { status: "unreadable" };
      }
    }
    assertSupportedAgentSchemaVersion(engine ?? db, pathname);
    const existing = readExistingAgentSchemaMeta(engine ?? db);
    if (!existing) {
      return { status: "unowned" };
    }
    if (existing.role !== "agent" || !existing.agentId) {
      return { status: "unreadable" };
    }
    return { status: "owned", agentId: normalizeAgentId(existing.agentId) };
  } catch {
    return { status: "unreadable" };
  } finally {
    try {
      engine?.close();
    } finally {
      db?.close();
    }
  }
}
