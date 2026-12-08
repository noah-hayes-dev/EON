import { afterEach, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import {
  closeEonAgentDatabasesAsync,
  openEonAgentDatabase,
} from "../state/eon-agent-db.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
} from "../state/eon-state-db.js";
import { listSqliteSidecars } from "../test-utils/store-snapshot.test-support.js";
import { noteDoctorAgentDatabasePathHealth } from "./doctor-agent-database-paths.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

afterEach(async () => {
  await closeEonAgentDatabasesAsync();
  await closeEonStateDatabaseAsync();
});

it("takes the repair's write path for a registry no connection holds, leaving no sidecars", async () => {
  const root = tempDirs.make("openclaw-doctor-agent-paths-");
  const env = { OPENCLAW_STATE_DIR: root } as NodeJS.ProcessEnv;
  openEonAgentDatabase({ agentId: "main", env });
  await closeEonAgentDatabasesAsync();
  await closeEonStateDatabaseAsync();
  expect(listSqliteSidecars(root)).toEqual([]);

  // A read-only look would create the WAL sidecars and could not remove them.
  expect(noteDoctorAgentDatabasePathHealth({ env, shouldRepair: true })).toEqual([]);
  closeEonStateDatabaseForTest();

  expect(listSqliteSidecars(root)).toEqual([]);
});
