import fs from "node:fs";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  isEonStateDatabaseOpen,
  openEonStateDatabase,
} from "../../state/eon-state-db.js";
import { installDeliveryQueueTmpDirHooks } from "./delivery-queue.test-helpers.js";

describe("installDeliveryQueueTmpDirHooks", () => {
  let caseDir = "";

  // Parent hooks run after the fixture's inner afterEach, before its afterAll.
  afterEach(() => {
    expect(isEonStateDatabaseOpen()).toBe(false);
  });

  afterAll(() => {
    expect(fs.existsSync(caseDir)).toBe(false);
  });

  describe("per-case cleanup", () => {
    const { tmpDir } = installDeliveryQueueTmpDirHooks();

    it("closes state per case and removes the directory after the suite", () => {
      caseDir = tmpDir();
      openEonStateDatabase({ env: { ...process.env, OPENCLAW_STATE_DIR: caseDir } });
      expect(isEonStateDatabaseOpen()).toBe(true);
      expect(fs.existsSync(caseDir)).toBe(true);
    });
  });
});
