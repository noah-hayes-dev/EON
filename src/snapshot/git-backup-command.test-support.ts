import { backupGitCreateCommand } from "../commands/backup-git.js";
import { defaultRuntime } from "../runtime.js";
import { closeEonAgentDatabasesAsync } from "../state/eon-agent-db.js";
import { closeEonStateDatabaseAsync } from "../state/eon-state-db.js";

try {
  const agentId = process.argv[3];
  await backupGitCreateCommand(defaultRuntime, {
    repository: process.argv[2],
    ...(agentId ? { agents: [agentId] } : { all: true }),
    json: true,
  });
} finally {
  await closeEonAgentDatabasesAsync();
  await closeEonStateDatabaseAsync();
}
