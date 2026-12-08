import { vi } from "vitest";
import { closeEonStateDatabaseForTest } from "../../state/eon-state-db.js";

export function cleanupUpdateCommandTest() {
  closeEonStateDatabaseForTest();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
}
