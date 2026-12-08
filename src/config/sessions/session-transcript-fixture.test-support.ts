import { openEonAgentDatabase } from "../../state/eon-agent-db.js";
import { withEonTestState } from "../../test-utils/eon-test-state.js";
import type { EonTestState } from "../../test-utils/eon-test-state.js";

export function transcriptScope(env: NodeJS.ProcessEnv, sessionId: string, storePath: string) {
  return { agentId: "main", env, sessionId, sessionKey: `agent:main:${sessionId}`, storePath };
}

export function withTranscriptDatabase<T>(
  sessionId: string,
  run: (fixture: {
    state: EonTestState;
    database: ReturnType<typeof openEonAgentDatabase>;
    scope: ReturnType<typeof transcriptScope>;
  }) => Promise<T>,
) {
  return withEonTestState({ scenario: "minimal" }, (state) => {
    const database = openEonAgentDatabase({ agentId: "main", env: state.env });
    return run({ state, database, scope: transcriptScope(state.env, sessionId, database.path) });
  });
}
