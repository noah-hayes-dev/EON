import { backup } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { loadSessionEntry, upsertSessionEntryCore } from "../config/sessions/session-accessor.js";
import { makeCronJob } from "../cron/delivery.test-helpers.js";
import { loadCronStore, saveCronStore } from "../cron/store.js";
import { openNodeSqliteDatabase } from "../infra/node-sqlite.js";
import { closeStateDatabaseForTest } from "../test-utils/database-cleanup.js";
import { withEonTestState } from "../test-utils/eon-test-state.js";
import { withAgentDatabaseMaintenanceLease } from "./eon-agent-db-maintenance-lease.js";
import { persistAgentSchemaMetadata } from "./eon-agent-db-metadata-write.js";
import {
  closeEonAgentDatabasesForTest,
  ensureEonAgentDatabaseSchema,
  OPENCLAW_AGENT_SCHEMA_VERSION,
  openEonAgentDatabase,
} from "./eon-agent-db.js";
import { removeCanonicalValidationFromHistoricalAgentFixture } from "./eon-agent-db.test-support.js";
import { restoreEmptyV21StorageForHistoricalFixture } from "./eon-agent-schema-v21.test-support.js";
import { OPENCLAW_STATE_SCHEMA_VERSION } from "./eon-state-db-contract.js";
import { openEonStateDatabase } from "./eon-state-db.js";
import {
  addPreCutoverClientCredentialTablesForTest,
  restorePreTemplateStateIdentifiersForTest,
  withStateMigrationBackupForTest,
} from "./eon-state-schema.test-support.js";

describe("creator namespace upgrades", () => {
  it("qualifies only proven historical seams atomically and keeps a restorable backup", async () => {
    await withEonTestState({ scenario: "minimal" }, async (state) => {
      setRuntimeConfigSnapshot({});
      const options = { agentId: "main", env: state.env };
      const cases = [
        ["operator", "profile"],
        ["run", "profile"],
        ["channel", "channel"],
        ["cron", "unknown"],
        [undefined, "unknown"],
      ] as const;
      for (const [via] of cases) {
        await upsertSessionEntryCore(
          { ...options, sessionKey: `agent:main:${via ?? "unknown"}` },
          {
            sessionId: via ?? "unknown",
            updatedAt: 10,
            createdAt: 5,
            createdVia: via,
            createdActor: { type: "human", source: "unknown", id: "same-id", label: "Retain me" },
            sandbox: "required",
            visibility: "draft",
          },
        );
      }
      await upsertSessionEntryCore(
        { ...options, sessionKey: "agent:main:legacy" },
        {
          sessionId: "legacy",
          updatedAt: 10,
          createdVia: "operator",
        },
      );
      const databasePath = openEonAgentDatabase(options).path;
      // Retire automatic maintenance before constructing the historical snapshot.
      closeEonAgentDatabasesForTest();
      const db = openNodeSqliteDatabase(databasePath);
      const backupPath = state.path("before.sqlite");
      const migrate = () =>
        ensureEonAgentDatabaseSchema(db, { ...options, path: databasePath });
      try {
        restoreEmptyV21StorageForHistoricalFixture(db);
        removeCanonicalValidationFromHistoricalAgentFixture(db);
        db.exec(
          `UPDATE session_nodes SET entry_json = json_set(entry_json, '$.createdBy', json('{"id":"old-id","label":"Legacy label"}')) WHERE session_key = 'agent:main:legacy'`,
        );
        db.exec(`UPDATE session_nodes SET entry_json = json_remove(entry_json, '$.createdActor.source');
        PRAGMA user_version = 18;`);
        persistAgentSchemaMetadata(db, "main", 18);
        await backup(db, backupPath);
        expect(migrate).toThrow(/maintenance/);
        const execute = db.exec.bind(db);
        const fault = vi.spyOn(db, "exec").mockImplementation((sql) => {
          if (sql === `PRAGMA user_version = ${OPENCLAW_AGENT_SCHEMA_VERSION}`) {
            throw new Error("injected commit failure");
          }
          return execute(sql);
        });
        try {
          await expect(
            withAgentDatabaseMaintenanceLease({ env: state.env }, async () => migrate()),
          ).rejects.toThrow(/injected/);
        } finally {
          fault.mockRestore();
        }
        expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(18);
        expect(
          db
            .prepare(
              "SELECT json_extract(entry_json, '$.createdActor.source') AS source FROM session_nodes",
            )
            .all()
            .every((row) => row.source === null),
        ).toBe(true);
        await withAgentDatabaseMaintenanceLease({ env: state.env }, async () => migrate());
        expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(
          OPENCLAW_AGENT_SCHEMA_VERSION,
        );
        expect(
          db.prepare("SELECT schema_version FROM schema_meta WHERE meta_key = 'primary'").get()
            ?.schema_version,
        ).toBe(OPENCLAW_AGENT_SCHEMA_VERSION);
        expect(db.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
        expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      } finally {
        db.close();
      }
      for (const [via, source] of cases) {
        expect(
          loadSessionEntry({ ...options, sessionKey: `agent:main:${via ?? "unknown"}` }),
        ).toMatchObject({
          createdActor: { type: "human", source, id: "same-id", label: "Retain me" },
          sandbox: "required",
          visibility: "draft",
          createdAt: 5,
        });
      }
      expect(loadSessionEntry({ ...options, sessionKey: "agent:main:legacy" })).toMatchObject({
        createdActor: { type: "human", source: "unknown", id: "old-id", label: "Legacy label" },
      });
      const restored = openNodeSqliteDatabase(backupPath, { readOnly: true });
      try {
        expect(restored.prepare("PRAGMA user_version").get()?.user_version).toBe(18);
        expect(restored.prepare("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
        expect(restored.prepare("SELECT count(*) AS count FROM session_nodes").get()?.count).toBe(
          cases.length + 1,
        );
      } finally {
        restored.close();
      }
    });
  });

  it("retains historical cron attribution as unknown through the actual store upgrade", async () => {
    await withEonTestState({ scenario: "minimal" }, async (state) => {
      setRuntimeConfigSnapshot({});
      const storePath = state.statePath("cron", "jobs.json");
      await saveCronStore(storePath, {
        version: 1,
        jobs: [
          {
            ...makeCronJob({}),
            createdActor: {
              type: "human",
              source: "profile",
              id: "same-id",
              label: "Retain me",
            },
          },
        ],
      });
      const initial = openEonStateDatabase({ env: state.env });
      restorePreTemplateStateIdentifiersForTest(initial.db);
      addPreCutoverClientCredentialTablesForTest(initial.db);
      initial.db
        .exec(`UPDATE cron_jobs SET job_json = json_remove(job_json, '$.createdActor.source');
        PRAGMA user_version = 13; UPDATE schema_meta SET schema_version = 13;`);
      await closeStateDatabaseForTest();
      await withStateMigrationBackupForTest({ env: state.env }, () =>
        openEonStateDatabase({ env: state.env }),
      );
      const reopened = openEonStateDatabase({ env: state.env });
      expect(reopened.db.prepare("PRAGMA user_version").get()?.user_version).toBe(
        OPENCLAW_STATE_SCHEMA_VERSION,
      );
      expect((await loadCronStore(storePath)).jobs[0]).toMatchObject({
        createdActor: {
          type: "human",
          source: "unknown",
          id: "same-id",
          label: "Retain me",
        },
      });
    });
  });
});
