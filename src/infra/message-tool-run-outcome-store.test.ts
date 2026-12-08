import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { memorySessionActorOwners } from "../config/sessions/session-actor-memory-owner.js";
import {
  closeEonAgentDatabasesAsync,
  closeEonAgentDatabasesForTest,
  getEonAgentDatabaseIfOpen,
} from "../state/eon-agent-db.js";
import { resolveIncognitoEonAgentSqlitePath } from "../state/eon-agent-db.paths.js";
import {
  closeEonStateDatabaseAsync,
  closeEonStateDatabaseForTest,
} from "../state/eon-state-db.js";
import { recordMessageToolRunOutcome } from "./message-tool-run-outcome-store.js";

const tempDirs = useAutoCleanupTempDirTracker(afterEach);

let env: NodeJS.ProcessEnv;
let target: { agentId: string; env: NodeJS.ProcessEnv };
beforeEach(() => {
  env = { OPENCLAW_STATE_DIR: tempDirs.make("openclaw-message-tool-outcome-") };
  target = { agentId: "main", env };
});

type Outcome = Parameters<typeof recordMessageToolRunOutcome>[0];

const outcomeInput = (runId: string, overrides: Partial<Outcome> = {}) => ({
  ...target,
  sessionKey: "agent:main:main",
  provider: "openai",
  model: "gpt-5.6-luna",
  outcome: "mute" as const,
  runStatus: "completed" as const,
  occurredAt: 100,
  ...overrides,
  runId,
});

const recordOutcome = (runId: string, overrides?: Parameters<typeof outcomeInput>[1]) =>
  recordMessageToolRunOutcome(outcomeInput(runId, overrides));

afterEach(async () => {
  vi.restoreAllMocks();
  await closeEonAgentDatabasesAsync();
  closeEonAgentDatabasesForTest();
  await closeEonStateDatabaseAsync();
  closeEonStateDatabaseForTest();
});

describe("message-tool run outcome store", () => {
  it("does not recreate an absent incognito session for late outcome metadata", async () => {
    await expect(
      recordOutcome("private", {
        sessionKey: "agent:main:dashboard:incognito-outcome",
        runStatus: "aborted",
      }),
    ).rejects.toThrow("incognito");
    const privateTarget = { ...target, path: resolveIncognitoEonAgentSqlitePath(target) };
    expect(memorySessionActorOwners.read(privateTarget)).toBeUndefined();
    expect(getEonAgentDatabaseIfOpen(privateTarget)).toBeUndefined();
    expect(getEonAgentDatabaseIfOpen(target)).toBeUndefined();
  });
});
