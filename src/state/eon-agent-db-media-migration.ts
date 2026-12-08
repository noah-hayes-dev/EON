import type { DatabaseSync } from "node:sqlite";
import type { SqliteIntegrityOperation } from "../infra/sqlite-integrity.js";
import { readSqliteUserVersion } from "../infra/sqlite-user-version.js";
import { configureSqlitePreSchemaPragmas } from "../infra/sqlite-wal.js";
import { normalizeAgentId } from "../routing/session-key.js";
import {
  AGENT_MEDIA_SCHEMA_VERSION,
  type EonAgentDatabaseOptions,
} from "./eon-agent-db-contract.js";
import * as maintenanceAuthority from "./eon-agent-db-lease.js";
import { agentDatabaseIntegrityBeforeMutationSteps } from "./eon-agent-db-schema-admission.js";
import {
  assertExistingAgentSchemaOwner,
  readExistingAgentSchemaMeta,
} from "./eon-agent-db-schema-helpers.js";
import { ensureEonAgentSchema } from "./eon-agent-db-schema.js";
import { assertSupportedAgentMigrationSchemas } from "./eon-agent-db-session-migrations.js";
import { resolveEonAgentSqlitePath } from "./eon-agent-db.paths.js";
import { OPENCLAW_SQLITE_BUSY_TIMEOUT_MS } from "./eon-state-db-contract.js";

/** Upgrade older owned databases to the structural schema required by the media cutover. */
export function* migrateEonAgentDatabaseToMediaPrerequisiteSchemaSteps(
  db: DatabaseSync,
  options: EonAgentDatabaseOptions & { integrityCheck?: "quick" | "full" },
): SqliteIntegrityOperation<void> {
  const targetVersion = AGENT_MEDIA_SCHEMA_VERSION - 1;
  const userVersion = readSqliteUserVersion(db);
  if (userVersion > targetVersion) {
    return;
  }
  const agentId = normalizeAgentId(options.agentId);
  const pathname = resolveEonAgentSqlitePath({ ...options, agentId });
  assertExistingAgentSchemaOwner(readExistingAgentSchemaMeta(db), agentId, pathname);
  assertSupportedAgentMigrationSchemas(db, pathname, userVersion);
  if (db.location()) {
    maintenanceAuthority.invalidateEonAgentDatabaseIntegrityBeforeMutation(pathname);
  }
  yield* agentDatabaseIntegrityBeforeMutationSteps(db, agentId, pathname, {
    integrityCheck: options.integrityCheck,
  });
  configureSqlitePreSchemaPragmas(db, {
    busyTimeoutMs: OPENCLAW_SQLITE_BUSY_TIMEOUT_MS,
  });
  ensureEonAgentSchema(
    db,
    agentId,
    pathname,
    targetVersion,
    undefined,
    undefined,
    false,
    options.integrityCheck,
  );
}
