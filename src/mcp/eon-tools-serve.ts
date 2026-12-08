/**
 * Standalone MCP server for selected built-in OpenClaw tools.
 *
 * Run via: node --import tsx src/mcp/eon-tools-serve.ts
 * Or: bun src/mcp/eon-tools-serve.ts
 */
import { pathToFileURL } from "node:url";
import { resolveRequesterToolPolicies } from "../agents/requester-tool-policy.js";
import { withPreparedSessionCapabilityRead } from "../agents/subagents/spawn/subagent-session-store.js";
import { isToolAllowedByPolicies } from "../agents/tool-policy-match.js";
import { AUTOMATIONS_TOOL_NAME } from "../agents/tools/automations-tool-name.js";
import type { AnyAgentTool } from "../agents/tools/common.js";
import { createCronTool } from "../agents/tools/cron-tool.js";
import { createSystemAgentTool } from "../agents/tools/system-agent-tool.js";
import { captureRuntimeConfigAsyncReader, getRuntimeConfig } from "../config/config.js";
import type { EonConfig } from "../config/types.eon.js";
import { formatErrorMessage } from "../infra/errors.js";
import {
  OPENCLAW_TOOLS_MCP_AGENT_SESSION_KEY_ENV,
  resolveToolsMcpAgentSessionKey as resolveEonToolsMcpAgentSessionKey,
  resolveToolsMcpAgentId,
  resolveToolsMcpSessionContext,
} from "./agent-session-env.js";
import {
  resolveEonToolsMcpSystemAgentApproval,
  resolveEonToolsMcpSystemAgentSurface,
  resolveEonToolsMcpToolSelection,
} from "./eon-tools-serve-config.js";
import { connectToolsMcpServerToStdio, createToolsMcpServer } from "./tools-stdio-server.js";

export {
  OPENCLAW_TOOLS_MCP_SYSTEM_AGENT_SURFACE_ENV,
  OPENCLAW_TOOLS_MCP_TOOLS_ENV,
} from "./eon-tools-serve-config.js";

export { OPENCLAW_TOOLS_MCP_AGENT_SESSION_KEY_ENV } from "./agent-session-env.js";

export async function resolveEonToolsForMcp(
  params: {
    agentId?: string;
    config?: EonConfig;
  } = {},
): Promise<AnyAgentTool[]> {
  const selection = resolveEonToolsMcpToolSelection();
  const agentSessionKey = resolveEonToolsMcpAgentSessionKey();
  const tools = selection.map((tool) => {
    if (tool === "openclaw") {
      return createSystemAgentTool({
        agentId: params.agentId,
        surface: resolveEonToolsMcpSystemAgentSurface(),
        ...resolveEonToolsMcpSystemAgentApproval(),
      });
    }
    if (!agentSessionKey) {
      throw new Error(`${OPENCLAW_TOOLS_MCP_AGENT_SESSION_KEY_ENV} is required`);
    }
    const context = resolveToolsMcpSessionContext({ agentSessionKey, agentId: params.agentId });
    return createCronTool({
      agentSessionKey,
      agentId: context.agentId,
      // Same host-config resolution as plugin-tools-serve: the advertised cron
      // surface must reflect this deployment's cron.triggers.enabled gate.
      config: params.config ?? getRuntimeConfig(),
      creatorToolAllowlist: [{ name: AUTOMATIONS_TOOL_NAME }],
    });
  });
  if (!agentSessionKey) {
    return tools;
  }
  const requesterPolicies = await withPreparedSessionCapabilityRead(() =>
    resolveRequesterToolPolicies({
      config: params.config ?? getRuntimeConfig(),
      agentId: params.agentId,
      sessionKey: agentSessionKey,
      senderPolicyMode: "never",
    }),
  );
  return tools.filter((tool) =>
    isToolAllowedByPolicies(tool.name, [
      requesterPolicies.groupPolicy,
      requesterPolicies.senderPolicy,
      requesterPolicies.subagentPolicy,
      requesterPolicies.inheritedToolPolicy,
    ]),
  );
}

async function serveEonToolsMcp(): Promise<void> {
  const { selectStandaloneProcessDatabaseEngine } =
    await import("../commands/config-preflight-snapshot.js");
  await selectStandaloneProcessDatabaseEngine();
  const server = createToolsMcpServer({
    name: "openclaw-tools",
    tools: await resolveEonToolsForMcp({
      agentId: resolveToolsMcpAgentId(),
      config: await captureRuntimeConfigAsyncReader()(),
    }),
  });
  await connectToolsMcpServerToStdio(server);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  serveEonToolsMcp().catch((err: unknown) => {
    process.stderr.write(`openclaw-tools-serve: ${formatErrorMessage(err)}\n`);
    process.exitCode = 1;
  });
}
