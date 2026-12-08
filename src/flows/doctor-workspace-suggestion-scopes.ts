import { listAgentIds, resolveAgentWorkspaceDir } from "../agents/agent-scope.js";
import type { EonConfig } from "../config/types.eon.js";

type DoctorWorkspaceSuggestionScope = {
  agentId: string;
  workspaceDir: string;
  labelAgent: boolean;
};

/** An explicitly empty roster owns no workspaces to inspect. */
export function resolveDoctorWorkspaceSuggestionScopes(
  cfg: EonConfig,
): DoctorWorkspaceSuggestionScope[] {
  const agentIds = listAgentIds(cfg);
  const labelAgent = agentIds.length > 1;
  return agentIds.map((agentId) => ({
    agentId,
    workspaceDir: resolveAgentWorkspaceDir(cfg, agentId),
    labelAgent,
  }));
}
