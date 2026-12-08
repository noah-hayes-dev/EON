import type {
  EonStateDatabaseOptions,
  EonStateSchemaReadAdmission,
} from "../state/eon-state-db-contract.js";
import { isStatePostgres } from "../state/eon-state-db-engine.js";
import {
  withExistingEonStateDatabaseArtifactPreservingReadOnly,
  withExistingEonStateDatabaseCurrentReadOnly,
} from "../state/eon-state-db-readonly.js";
import type { EonStateReadOnlyDatabase } from "../state/eon-state-read.types.js";
import { withEngineStoreAdmission } from "./database-engine/admission-scope.js";

/** PostgreSQL reads admitted rows; SQLite retains private snapshots and legacy catalog admission. */
export function withUpdateRunRead<T>(
  operation: (database: EonStateReadOnlyDatabase) => T,
  options: EonStateDatabaseOptions & { allowNativeRead?: true },
  schemaAdmission?: EonStateSchemaReadAdmission,
): T | undefined {
  if (isStatePostgres()) {
    return withEngineStoreAdmission(() =>
      withExistingEonStateDatabaseCurrentReadOnly(operation, options),
    );
  }
  const read = options.allowNativeRead
    ? withExistingEonStateDatabaseCurrentReadOnly
    : withExistingEonStateDatabaseArtifactPreservingReadOnly;
  return read(operation, options, schemaAdmission);
}
