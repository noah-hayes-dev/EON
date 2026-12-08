import type { EngineConnection } from "../infra/sql-connection.js";
import { extractSqliteTableSchema } from "../infra/sqlite-schema-sql.js";
import type { EonStateDatabaseOptions } from "./eon-state-db-contract.js";
import { runExistingEonStateWriteTransaction } from "./eon-state-db-existing-write.js";
import type { EonStateLeaseContext } from "./eon-state-lease-context.js";
import { getEonDatabaseMaintenanceScope } from "./eon-state-maintenance-context.js";
import { OPENCLAW_STATE_SCHEMA_SQL } from "./eon-state-schema.js";

const existingAgentLeaseSchema = ["schema_meta", "state_leases", "agent_database_leases"]
  .map((table) =>
    extractSqliteTableSchema(OPENCLAW_STATE_SCHEMA_SQL, table, {
      endMarker: ") STRICT;",
      errorMessage: "Existing agent lease schema is unavailable.",
    }),
  )
  .join("\n");

export function withExistingAgentLeaseWrite<T>(
  maintenance: EonStateLeaseContext,
  options: EonStateDatabaseOptions,
  operation: (db: EngineConnection) => T,
): T {
  return runExistingEonStateWriteTransaction(
    ({ db }) => {
      maintenance.assertOwnedInTransaction(db);
      const result = operation(db);
      maintenance.assertOwnedInTransaction(db);
      return result;
    },
    options,
    {
      operationLabel: "agent.database.maintenance.admission",
      schemaSql: existingAgentLeaseSchema,
      integrityCheck: getEonDatabaseMaintenanceScope()?.sqliteIntegrityCheck,
      // Maintenance must drain published lease schemas before first-use provenance is added.
      schemaCompatibility: { allowedMissingColumns: ["agent_database_leases.provenance"] },
    },
  );
}
