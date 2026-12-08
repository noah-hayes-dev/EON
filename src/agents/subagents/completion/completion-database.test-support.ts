import { afterEach, beforeEach, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../../test/helpers/temp-dir.js";
import { resolvePreferredEonTmpDir } from "../../../infra/tmp-eon-dir.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
  openEonStateDatabase,
  type EonStateDatabase,
} from "../../../state/eon-state-db.js";
import { subagentRuns } from "../registry/subagent-registry-memory.js";
import { admitCompletionFixtureDatabase } from "./subagent-completion-admission.test-helpers.js";

export function useCompletionDatabase(prefix: string, closed?: () => void) {
  let database: EonStateDatabase;
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  beforeEach(async () => {
    vi.stubEnv("OPENCLAW_STATE_DIR", tempDirs.make(prefix, resolvePreferredEonTmpDir()));
    database = openEonStateDatabase();
    await admitCompletionFixtureDatabase();
  });
  afterEach(async () => {
    await closeEonStateDatabaseAsync();
    closed?.();
    subagentRuns.clear();
    closeEonStateDatabaseForTest();
    vi.unstubAllEnvs();
  });
  return {
    get value() {
      return database;
    },
    set value(opened: EonStateDatabase) {
      database = opened;
    },
  };
}
