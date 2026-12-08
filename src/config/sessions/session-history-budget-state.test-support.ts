import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { resetAgentRunRegistryForTest } from "../../infra/agent-run-registry.js";
import * as tmpDirOwner from "../../infra/tmp-eon-dir.js";
import {
  closeEonAgentDatabasesAsync,
  closeEonAgentDatabasesForTest,
} from "../../state/eon-agent-db.js";
import {
  createEonTestState,
  type EonTestState,
} from "../../test-utils/eon-test-state.js";
import { enforceSqliteSessionHistoryDiskBudget } from "./session-history-eviction.js";

export function installHistoryBudgetState(
  prefix: string,
  setup: (state: EonTestState, tempDir: string, storePath: string) => void,
  overrideTmp = true,
) {
  let state: EonTestState;
  let storePath: string;
  beforeEach(async () => {
    state = await createEonTestState({ prefix, layout: "state-only" });
    if (overrideTmp) {
      vi.spyOn(tmpDirOwner, "resolvePreferredEonTmpDir").mockReturnValue(state.root);
    }
    const tempDir = state.sessionsDir();
    fs.mkdirSync(tempDir, { recursive: true });
    storePath = path.join(tempDir, "sessions.json");
    setup(state, tempDir, storePath);
  });
  afterEach(async () => {
    resetAgentRunRegistryForTest();
    vi.restoreAllMocks();
    await enforceSqliteSessionHistoryDiskBudget({
      storePath,
      mode: "warn",
      maintenance: { maxDiskBytes: null, highWaterBytes: null },
    });
    await closeEonAgentDatabasesAsync();
    closeEonAgentDatabasesForTest();
    await state.cleanup();
  });
}
