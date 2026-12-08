import { StartupMaintenanceRequiredError } from "../infra/startup-maintenance-required.js";

export class EonAgentDatabaseMediaMigrationRequiredError extends StartupMaintenanceRequiredError {
  constructor(
    readonly pathname: string,
    readonly schemaVersion: number,
  ) {
    super(
      "agent-media",
      `EON agent database ${pathname} uses schema version ${schemaVersion}; run eon doctor --fix to migrate persisted media before using it.`,
    );
    this.name = "EonAgentDatabaseMediaMigrationRequiredError";
  }
}
