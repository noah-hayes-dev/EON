import { createEonDatabaseMaintenanceScope } from "../state/eon-state-db-async-lifecycle.js";

export async function withMaintenance<T>(run: () => Promise<T>) {
  const maintenance = createEonDatabaseMaintenanceScope({
    schemaMaintenance: true,
    assertOwnerCurrent: () => {},
  });
  try {
    return await maintenance.run(run);
  } finally {
    await maintenance.close();
  }
}
