import { executeExistingEonStateRead } from "../state/eon-state-db-readonly.js";
import type { EonStateDatabaseOptions } from "../state/eon-state-db.js";
import type { EonStateReadOptions } from "../state/eon-state-read.types.js";
import type { TemplateInventory } from "./inventory-read.kernel.js";

export async function readTemplateInventory(
  options: EonStateDatabaseOptions = {},
  readOptions?: EonStateReadOptions,
): Promise<TemplateInventory> {
  const reply = await executeExistingEonStateRead(
    options,
    { type: "templates.inventory" },
    readOptions,
  );
  if (!reply) {
    return { installs: [], packages: [], workspaceFiles: [], mcpServers: [], cronJobs: [] };
  }
  return reply.inventory;
}
