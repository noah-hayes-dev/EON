import { closeEonAgentDatabasesAsync } from "../../state/eon-agent-db.js";
import { closeEonStateDatabaseAsync } from "../../state/eon-state-db.js";
import { withTestDir } from "../../test-helpers/temp-dir.js";

/** Settle retained worker leases before removing the fixture's database files. */
export async function withAcpSessionTestDir<T>(
  options: Parameters<typeof withTestDir>[0],
  run: (dir: string) => Promise<T>,
): Promise<T> {
  return await withTestDir(options, async (dir) => {
    try {
      return await run(dir);
    } finally {
      await closeEonAgentDatabasesAsync();
      await closeEonStateDatabaseAsync();
    }
  });
}
