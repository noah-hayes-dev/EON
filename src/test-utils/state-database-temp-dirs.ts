import { afterEach, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
} from "../state/eon-state-db.js";

export function useStateDatabaseTempDirs() {
  return useAutoCleanupTempDirTracker((cleanup) =>
    afterEach(async () => {
      vi.restoreAllMocks();
      await closeEonStateDatabaseAsync();
      closeEonStateDatabaseForTest();
      cleanup();
    }),
  );
}
