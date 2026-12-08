import path from "node:path";
import { expect } from "vitest";
import {
  listSessionParticipantsReadOnly,
  upsertSessionEntryCore,
} from "../../config/sessions/session-accessor.js";
import { runEonAgentWriteAdmission } from "../../state/eon-agent-write-admission.js";
import { withEonTestState } from "../../test-utils/eon-test-state.js";

export async function expectAcpSessionParticipantInput(
  sessionKey: string,
  dispatch: () => Promise<void>,
) {
  await withEonTestState({ scenario: "minimal" }, async (state) => {
    const scope = {
      agentId: "codex-acp",
      env: state.env,
      sessionKey,
      storePath: path.join(state.sessionsDir("codex-acp"), "sessions.json"),
    };
    await upsertSessionEntryCore(scope, {
      sessionId: "acp-participant-session",
      updatedAt: 1,
    });
    await dispatch();
    await Promise.resolve();
    await runEonAgentWriteAdmission({ agentId: "codex-acp", env: state.env }, () => undefined);
    expect(listSessionParticipantsReadOnly(scope).get(sessionKey)).toHaveLength(1);
  });
}
