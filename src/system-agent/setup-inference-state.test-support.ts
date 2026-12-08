import { vi } from "vitest";
import { clearConfigCache } from "../config/config.js";
import { closeEonAgentDatabasesForTest } from "../state/eon-agent-db.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
} from "../state/eon-state-db.js";
import { tempDirs } from "./setup-inference-activate.test-support.js";

export async function resetSetupInferenceState() {
  closeEonAgentDatabasesForTest();
  await closeEonStateDatabaseAsync();
  closeEonStateDatabaseForTest();
  tempDirs.cleanup();
  clearConfigCache();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}
