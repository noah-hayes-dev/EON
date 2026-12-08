import { assertEonStateDatabaseOwner } from "../state/eon-state-db-maintenance.js";
import {
  withExistingEonStateDatabaseArtifactPreservingReadOnly,
  withExistingEonStateDatabaseReadOnly,
} from "../state/eon-state-db-readonly.js";
import type { WorkerOperationContext } from "../state/worker-operation-registry.js";
import { readTemplateInstallSchemaVersionRows } from "./provenance-runtime-read.kernel.js";

export const templateInstallSchemaOperations = {
  "templates.install-schema-versions": (
    input: { artifactPreservingReadOnly: boolean },
    context: WorkerOperationContext,
  ) => {
    const read = input.artifactPreservingReadOnly
      ? withExistingEonStateDatabaseArtifactPreservingReadOnly
      : withExistingEonStateDatabaseReadOnly;
    return read(({ db, path: pathname }) => {
      assertEonStateDatabaseOwner(db, { pathname });
      return readTemplateInstallSchemaVersionRows(db);
    }, context.stateOptions());
  },
};
