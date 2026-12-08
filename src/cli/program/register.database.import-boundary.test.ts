import { expect, it } from "vitest";
import { findSourceImportBackedges } from "../../../test/helpers/source-import-closure.js";

it("keeps database registration independent of schema and ownership operation runtimes", () => {
  expect(
    findSourceImportBackedges("src/cli/program/register.database.ts", [
      "src/state/eon-agent-schema-inspection.ts",
      "src/state/eon-database-preflight.ts",
      "src/state/eon-state-db-maintenance.ts",
      "src/state/eon-state-ownership-operations.ts",
      "src/state/eon-state-ownership.ts",
    ]),
  ).toEqual([]);
});
