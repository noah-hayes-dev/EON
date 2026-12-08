import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isPostgresSqlConnection } from "../infra/sql-connection.js";
import { withEonTestState } from "../test-utils/eon-test-state.js";
import type {
  EonAgentDatabase,
  EonAgentDatabaseOptions,
} from "./eon-agent-db-contract.js";
import {
  getEonAgentDatabaseValidation,
  invalidateEonAgentDatabaseValidation,
} from "./eon-agent-db-validation-cache.js";
import {
  closeEonAgentDatabaseByPath,
  openEonAgentDatabase,
} from "./eon-agent-db.js";

type NativeAgentDatabase = EonAgentDatabase & { db: DatabaseSync };

function assertNativeAgentDatabase(
  database: EonAgentDatabase,
): asserts database is NativeAgentDatabase {
  if (isPostgresSqlConnection(database.db)) {
    throw new Error("Native validation fixture requires SQLite");
  }
}

export async function withReceiptFixture(
  populated: boolean,
  run: (
    database: NativeAgentDatabase,
    options: EonAgentDatabaseOptions,
  ) => void | Promise<void>,
) {
  await withEonTestState({ scenario: "minimal" }, async ({ env }) => {
    const options = { agentId: "main", env };
    let database = openEonAgentDatabase(options);
    assertNativeAgentDatabase(database);
    if (populated) {
      database.db.exec(`INSERT INTO session_nodes
        (session_key, current_session_id, entry_json, updated_at)
        VALUES ('agent:main:existing', 'existing', '{"sessionId":"existing","updatedAt":1}', 1);
        UPDATE session_nodes SET entry_valid = 1;
        DELETE FROM session_canonical_validation_pending;`);
      invalidateEonAgentDatabaseValidation(database.path, "a maintenance write");
      closeEonAgentDatabaseByPath(database.path);
      database = openEonAgentDatabase(options);
      assertNativeAgentDatabase(database);
    }
    await run(database, options);
  });
}

export function independentWorkerReceipt(database: EonAgentDatabase) {
  const receipt = getEonAgentDatabaseValidation(database);
  if (!receipt) {
    throw new Error("Expected physical validation receipt");
  }
  // A native first opener can establish proof before the host has any receipt.
  return {
    ...receipt,
    receiptId: randomUUID(),
    valid: receipt.valid.slice(0),
    revokedBy: receipt.revokedBy.slice(0),
    canonicalReady: receipt.canonicalReady.slice(0),
  };
}
