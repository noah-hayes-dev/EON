import path from "node:path";
import {
  resolveIncognitoEonAgentSqlitePath,
  resolveEonAgentSqlitePath,
} from "./eon-agent-db.paths.js";

/** Recovery also inventories disk collisions at the reserved incognito filename. */
export function resolveEonAgentDatabaseDiscoveryPaths(params: {
  agentDir: string;
  agentId: string;
  env: NodeJS.ProcessEnv;
}): string[] {
  return [
    resolveEonAgentSqlitePath(params),
    resolveIncognitoEonAgentSqlitePath(params),
  ].map((pathname) => path.join(params.agentDir, path.basename(pathname)));
}
