import { resolveAgentConfig } from "../agents/agent-scope-config.js";
import { normalizeAgentId } from "../routing/session-key.js";
import type { EonConfig } from "./types.eon.js";

export function resolveExecCommandHighlighting(params: {
  config?: EonConfig | null;
  agentId?: string | null;
}): boolean {
  const config = params.config ?? {};
  const globalValue = config.tools?.exec?.commandHighlighting;
  const agentId = params.agentId ? normalizeAgentId(params.agentId) : null;
  const agentValue = agentId
    ? resolveAgentConfig(config, agentId)?.tools?.exec?.commandHighlighting
    : undefined;
  // Agent-scoped config overrides the global exec setting; absent config stays disabled.
  return agentValue ?? globalValue ?? false;
}
