import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { requireNodeSqlite } from "../infra/node-sqlite.js";
import { closeStateDatabaseForTest } from "../test-utils/database-cleanup.js";
import "../test-utils/prepare-compiled-subprocesses.js";
import { invalidateEonAgentDatabaseIntegrityBeforeMutation } from "./eon-agent-db-lease.js";
import { recordEonAgentDatabaseOpenFailure } from "./eon-agent-db-lifecycle.js";
import { openEonAgentDatabaseReadOnly } from "./eon-agent-db-readonly.js";
import * as agentDb from "./eon-agent-db.js";
import { createCurrentEonAgentDatabaseFixtures } from "./eon-agent-db.test-support.js";
import { createEonDatabaseMaintenanceScope } from "./eon-state-db-async-lifecycle.js";

const tempDirs = useAutoCleanupTempDirTracker((cleanup) => {
  afterEach(async () => {
    await agentDb.closeEonAgentDatabasesAsync();
    agentDb.closeEonAgentDatabasesForTest();
    await closeStateDatabaseForTest();
    cleanup();
  });
});

it.each(["writable", "readonly", "async"] as const)(
  "refuses orphan rows and recovers %s admission after external repair",
  async (admission) => {
    const env = { OPENCLAW_STATE_DIR: tempDirs.make("agent-integrity-recovery-") };
    const options = { agentId: "worker-1", env };
    const databasePath = agentDb.resolveEonAgentSqlitePath(options);
    createCurrentEonAgentDatabaseFixtures(
      path.join(env.OPENCLAW_STATE_DIR, "template.sqlite"),
      [{ path: databasePath, agentId: options.agentId }],
    );

    const { DatabaseSync } = requireNodeSqlite();
    {
      using corrupted = new DatabaseSync(databasePath);
      corrupted.exec(`PRAGMA foreign_keys = OFF;
        INSERT INTO session_windows (session_id, session_key, created_at, updated_at)
          VALUES ('orphan-window', 'missing-node', 1, 1);`);
      expect(
        ["quick_check", "integrity_check", "foreign_key_check"].map((check) =>
          corrupted.prepare(`PRAGMA ${check}`).get(),
        ),
      ).toEqual([
        { quick_check: "ok" },
        { integrity_check: "ok" },
        { table: "session_windows", rowid: 1, parent: "session_nodes", fkid: 1 },
      ]);
    }

    invalidateEonAgentDatabaseIntegrityBeforeMutation(databasePath);
    const maintenance = createEonDatabaseMaintenanceScope({ sqliteIntegrityCheck: "full" });
    expect(() => maintenance.run(() => agentDb.openEonAgentDatabase(options))).toThrow(
      /foreign_key_check failed.*session_windows row 1 references session_nodes \(foreign key 1\)/iu,
    );
    await maintenance.close();
    if (admission === "readonly") {
      const failure = new Error("foreign_key_check failed before external repair");
      failure.name = "SqliteIntegrityError";
      recordEonAgentDatabaseOpenFailure(databasePath, failure);
      using changed = new DatabaseSync(databasePath);
      changed.prepare("UPDATE session_windows SET updated_at = 2").run();
    }
    const open = async () => {
      if (admission === "readonly") {
        const result = openEonAgentDatabaseReadOnly(options);
        expect(result.found).toBe(true);
        if (result.found) {
          result.database.close();
        }
      } else if (admission === "async") {
        await agentDb.withEonAgentDatabaseAsync(options, () => undefined);
      } else {
        agentDb.openEonAgentDatabase(options);
      }
    };
    await expect(open()).rejects.toThrow("foreign_key_check failed");
    {
      using repaired = new DatabaseSync(databasePath);
      repaired.prepare("DELETE FROM session_windows WHERE session_id = ?").run("orphan-window");
      expect(repaired.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    }
    await expect(open()).resolves.toBeUndefined();
  },
);
