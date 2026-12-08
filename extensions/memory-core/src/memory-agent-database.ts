import { resolveEonAgentSqlitePath } from "openclaw/plugin-sdk/sqlite-runtime";
import { resolveStateDir } from "openclaw/plugin-sdk/state-paths";

export function captureMemoryAgentDatabaseOptions(agentId: string) {
  const env = { ...process.env, OPENCLAW_STATE_DIR: resolveStateDir() };
  return { agentId, env, path: resolveEonAgentSqlitePath({ agentId, env }) };
}

export function captureMemoryAgentReadTarget(
  options: Parameters<typeof resolveEonAgentSqlitePath>[0],
) {
  return {
    agentId: options.agentId,
    databasePath: resolveEonAgentSqlitePath(options),
    stateDir: resolveStateDir(options.env),
  };
}
