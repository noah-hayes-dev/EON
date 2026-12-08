import { expect, it } from "vitest";
import { openEonAgentDatabase } from "../../state/eon-agent-db.js";
import { resolveEonAgentSqlitePath } from "../../state/eon-agent-db.paths.js";
import { withEonTestState } from "../../test-utils/eon-test-state.js";
import { replaceSessionEntrySync } from "./session-accessor.sqlite-entry.js";
import {
  isSessionDeliveryGenerationRevokedError,
  prepareLeaseFacts,
} from "./session-delivery-generation.js";

// Stored references follow the key through a new transcript id or a reset. Live writers
// pin the transcript; a scheduled occurrence pins its lifecycle.
it.each([
  { row: "edited", exact: undefined, current: true },
  { row: "reset", exact: undefined, current: true },
  { row: "edited", exact: "transcript", current: false },
  { row: "reset", exact: "lifecycle", current: false },
] as const)(
  "a $row conversation is current=$current for $exact",
  async ({ row, exact, current }) => {
    await withEonTestState({ scenario: "minimal" }, async (state) => {
      const storePath = resolveEonAgentSqlitePath({ agentId: "main", env: state.env });
      openEonAgentDatabase({ agentId: "main", path: storePath, env: state.env });
      const target = { agentId: "main", sessionKey: "agent:main:dashboard:edited", storePath };
      replaceSessionEntrySync(target, {
        sessionId: row === "edited" ? "edited-session" : "original-session",
        lifecycleRevision: row === "edited" ? "original" : "reset",
        updatedAt: 1,
      });
      const prepared = prepareLeaseFacts({
        ...target,
        sessionId: "original-session",
        lifecycleRevision: "original",
        ...(exact ? { exact } : {}),
      });
      if (!current) {
        await expect(prepared).rejects.toSatisfy(isSessionDeliveryGenerationRevokedError);
        return;
      }
      const lease = await prepared;
      try {
        expect(() => lease.assertCurrent()).not.toThrow();
      } finally {
        lease.release();
      }
    });
  },
);
