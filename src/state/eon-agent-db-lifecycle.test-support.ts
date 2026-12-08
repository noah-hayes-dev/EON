import { afterEach } from "vitest";
import { createTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeEonAgentDatabasesAsync,
  closeEonAgentDatabasesForTest,
} from "./eon-agent-db-lifecycle.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
} from "./eon-state-db.js";

/** Release callers before native handles, and native handles before their files. */
export function useAgentDatabaseDirectories(beforeClose: () => void | Promise<void> = () => {}) {
  const directories = createTempDirTracker();
  afterEach(async () => {
    await beforeClose();
    await closeEonAgentDatabasesAsync();
    closeEonAgentDatabasesForTest();
    await closeEonStateDatabaseAsync();
    closeEonStateDatabaseForTest();
    directories.cleanup();
  });
  return directories;
}
