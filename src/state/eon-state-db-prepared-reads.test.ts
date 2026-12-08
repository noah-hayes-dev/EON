import { constants } from "node:sqlite";
import { expect, it } from "vitest";
import { requireNativeSqliteDatabase } from "../test-utils/native-sqlite.js";
import { withEonTestState } from "../test-utils/eon-test-state.js";
import { withExistingEonStateDatabaseReadOnly } from "./eon-state-db-readonly.js";
import { openEonStateDatabase } from "./eon-state-db.js";
import { assertEonStateWriteAllowed } from "./eon-state-ownership.js";

it("keeps prepared queries reusable across ordinary reads and ownership checks", async () => {
  await withEonTestState({ label: "state-prepared-reads" }, async ({ env }) => {
    const { db, path } = openEonStateDatabase({ env });
    db.exec("CREATE TABLE prepared_read (value INTEGER); INSERT INTO prepared_read VALUES (42)");
    let readPreparations = 0;
    requireNativeSqliteDatabase(db).setAuthorizer((action, table) => {
      if (action === constants.SQLITE_READ && table === "prepared_read") {
        readPreparations++;
      }
      return constants.SQLITE_OK;
    });
    const read = db.prepare("SELECT value FROM prepared_read");
    expect(read.get()).toEqual({ value: 42 });
    expect(readPreparations).toBe(1);

    for (let iteration = 0; iteration < 3; iteration++) {
      expect(withExistingEonStateDatabaseReadOnly(() => read.get(), { env })).toEqual({
        value: 42,
      });
      assertEonStateWriteAllowed({ database: db, databasePath: path, env });
      expect(read.get()).toEqual({ value: 42 });
    }

    expect(readPreparations).toBe(1);
  });
});
