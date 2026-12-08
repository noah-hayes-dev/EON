import { withExistingEonStateDatabaseReadOnly } from "../state/eon-state-db-readonly.js";
import type { EonStateDatabaseOptions } from "../state/eon-state-db.js";
import { modelCatalogReadOperations } from "./remote-store.read.worker.js";

export function readRemoteModelCatalog(options: EonStateDatabaseOptions = {}) {
  return withExistingEonStateDatabaseReadOnly(
    ({ db }) => modelCatalogReadOperations["modelCatalog.remote.read"](undefined, db).row,
    options,
  );
}
