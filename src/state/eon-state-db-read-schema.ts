import { requireNativeDatabaseFile } from "../infra/database-engine/physical-facts.js";
import { isPostgresSqlConnection, type EngineConnection } from "../infra/sql-connection.js";
import type { SqliteSchemaErrorContext } from "../infra/sqlite-user-version.js";
import { getSqliteWorkerStateIntegrityAdmission } from "../infra/sqlite-worker-state-context.js";
import { assertExistingEonStateRuntimeSchema } from "./eon-state-db-existing-schema.js";
import type { EonStateIntegrityPolicy } from "./eon-state-db-integrity-admission.js";
import {
  assertSupportedStateSchemaVersion,
  type StateSchemaContentVersionRowReader,
} from "./eon-state-db-schema-version.js";

export function assertStateReadSchemaForPolicy(
  database: EngineConnection,
  pathname: string,
  existingSchema: boolean,
  integrityPolicy?: EonStateIntegrityPolicy,
  readContentVersionRow?: StateSchemaContentVersionRowReader,
  context: SqliteSchemaErrorContext = "runtime",
): void {
  if (isPostgresSqlConnection(database)) {
    if (integrityPolicy !== undefined) {
      requireNativeDatabaseFile("postgres", "integrity");
    }
    assertSupportedStateSchemaVersion(
      database,
      pathname,
      undefined,
      readContentVersionRow,
      context,
    );
    return;
  }
  if (existingSchema) {
    assertExistingEonStateRuntimeSchema(
      database,
      pathname,
      getSqliteWorkerStateIntegrityAdmission(),
      integrityPolicy,
      context,
    );
  } else {
    assertSupportedStateSchemaVersion(
      database,
      pathname,
      undefined,
      readContentVersionRow,
      context,
    );
  }
}
