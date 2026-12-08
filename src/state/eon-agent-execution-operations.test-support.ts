import { createAgentDatabaseMaintenanceOwner } from "./eon-agent-execution-maintenance.js";
import { createAgentWorkerOperationLoaders } from "./eon-agent-execution-operations.js";
import type { AgentWorkerOperationContext } from "./eon-agent-operation-context.js";

export function createAgentWorkerTestLoaders(
  context: Pick<AgentWorkerOperationContext, "options" | "open" | "admit">,
) {
  const maintenance = createAgentDatabaseMaintenanceOwner({
    databaseOptions: { ...context.options, env: context.options.env ?? process.env },
    openWriter: context.open,
    admit: context.admit,
  });
  return createAgentWorkerOperationLoaders(maintenance.operations);
}
