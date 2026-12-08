import { SqliteReadOnlyInspectionContentionError } from "../infra/sqlite-readonly-worker-protocol.js";
import { isSqliteSnapshotCapacityError } from "../infra/sqlite-snapshot-capacity-error.js";
import {
  describeRunningEonBuild,
  isNewerSqliteWriterVersion,
  SqliteSchemaVersionError,
} from "../infra/sqlite-user-version.js";
import { VERSION } from "../version.js";
import type {
  DeferredStateSchemaPublication,
  IncompatibleEonDatabase,
  IndeterminateEonDatabase,
  EonDatabaseSchemaPreflightOperation,
} from "./eon-database-preflight.types.js";
import { OPENCLAW_DATABASE_SCHEMA_DOCS_URL } from "./eon-state-db-contract.js";
import type { StateSchemaPublicationBlocker } from "./eon-state-schema-publication.js";

/** Fatal refusal when persisted schemas were written by a newer build. */
export class EonDatabaseSchemaPreflightError extends SqliteSchemaVersionError {
  constructor(
    readonly incompatibleDatabases: readonly IncompatibleEonDatabase[],
    options: { operation?: EonDatabaseSchemaPreflightOperation } = {},
  ) {
    const operation = options.operation ?? "gateway-startup";
    super(formatIncompatibleDatabaseSchemas(incompatibleDatabases, operation));
    this.name = "EonDatabaseSchemaPreflightError";
  }
}

function formatIncompatibleDatabase(database: IncompatibleEonDatabase): string {
  const agent = database.agentId ? ` for agent ${database.agentId}` : "";
  const writer = isNewerSqliteWriterVersion(database.writerAppVersion)
    ? `It was written by EON ${database.writerAppVersion}; it is newer than this Gateway (${VERSION}).`
    : `writer build ${database.writerAppVersion ?? "unknown"}.`;
  return `${database.kind} database${agent} ${database.path} uses schema ${database.foundVersion}; this build supports ${database.supportedVersion}; ${writer}`;
}

function formatIncompatibleDatabaseSchemas(
  incompatibleDatabases: readonly IncompatibleEonDatabase[],
  operation: EonDatabaseSchemaPreflightOperation,
): string {
  const prefix =
    operation === "doctor"
      ? "Doctor refused to continue"
      : operation === "gateway-restart"
        ? "Gateway refused restart"
        : "Gateway refused startup";
  return (
    `${prefix} because ${incompatibleDatabases.length} EON database schema(s) are newer than this build. ` +
    `${incompatibleDatabases.map(formatIncompatibleDatabase).join(" ")} ` +
    `Refused by ${describeRunningEonBuild()}. ` +
    (incompatibleDatabases.some((database) => isNewerSqliteWriterVersion(database.writerAppVersion))
      ? "Use the newer install that supports these schemas, or run openclaw update to update this Gateway service before restarting. To use an older build, stop the service and restore your pre-upgrade backup created with openclaw backup create. "
      : "Run a build at least as new as the writer that supports these schemas, or stop the service and restore your pre-upgrade backup created with openclaw backup create. ") +
    `See ${OPENCLAW_DATABASE_SCHEMA_DOCS_URL}.`
  );
}

export function createIndeterminateDatabaseReadinessError(
  indeterminate: readonly IndeterminateEonDatabase[],
  operation: EonDatabaseSchemaPreflightOperation,
  causes: WeakMap<IndeterminateEonDatabase, unknown>,
): unknown {
  const failures = indeterminate.flatMap((row) => (causes.has(row) ? [causes.get(row)] : []));
  // Preserve a single strict inspection's typed refusal; multiple rows keep the complete report.
  if (operation === "gateway-startup" && indeterminate.length === 1 && failures.length === 1) {
    return failures[0];
  }
  const shown = indeterminate
    .toSorted((left, right) => left.path.localeCompare(right.path))
    .map((database) => {
      const guidance =
        operation !== "doctor"
          ? ""
          : causes.get(database) instanceof SqliteReadOnlyInspectionContentionError
            ? " Wait a moment for write activity to settle, then retry the inspection."
            : isSqliteSnapshotCapacityError(causes.get(database))
              ? " Free snapshot disk space or quota, then retry the inspection."
              : " Stop EON processes, then restore the affected database from a verified backup.";
      return `${database.kind}${database.agentId ? ` ${database.agentId}` : ""} ${database.path}: ${database.reason}${guidance}`;
    });
  const action =
    operation === "doctor"
      ? "Doctor could not complete repair"
      : operation === "gateway-startup"
        ? "Gateway refused startup"
        : "Gateway refused restart";
  return new Error(
    `${action} because persisted database readiness could not be verified:\n${shown.join("\n")}${operation === "doctor" ? "" : "\nStop the Gateway and other OpenClaw processes, run openclaw doctor --fix, then retry."}`,
    { cause: new AggregateError(failures) },
  );
}

export function describeDeferredStateSchemaPublication(
  blocker: StateSchemaPublicationBlocker | undefined,
  databasePath: string,
  foundVersion: number,
  contentVersion: number,
): DeferredStateSchemaPublication {
  return {
    kind: "state",
    path: databasePath,
    foundVersion,
    contentVersion,
    ...(blocker ? { runId: blocker.runId, publishAfterMs: blocker.publishAfterMs } : {}),
    message: blocker
      ? `Schema content applied; version publication deferred until update run ${blocker.runId} finishes and its five-minute grace expires (or the running driver is abandoned for 30 minutes).`
      : "Schema content applied; version publication will complete on the next writable database open.",
  };
}
