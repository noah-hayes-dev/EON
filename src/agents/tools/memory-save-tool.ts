import { Type } from "typebox";
import { getRuntimeConfig } from "../../config/config.js";
import { resolveStateDir } from "../../config/state-dir.js";
import { resolveSessionAgentIds } from "../agent-scope.js";
import { executeMemorySave, parseMemorySaveInput } from "../memory-save.js";
import { memoryStoreFor } from "../memory-store.js";
import { stringEnum } from "../schema/typebox.js";
import { type AnyAgentTool, ToolInputError, jsonResult } from "./common.js";

/**
 * The memory write tool for EON's own store.
 *
 * Why core and not a plugin: the prompt section that tells the agent to write things down used to
 * name tools only the knowledge extension provides. On a machine without that extension the
 * instruction pointed at nothing. This tool is the floor under it, backed by the file store, so
 * "he told me once and it was remembered" holds with no plugin installed.
 */
const MEMORY_SOURCES = ["user_told", "agent_inference"] as const;

const MemorySaveToolSchema = Type.Object({
  subject: Type.String({
    description: 'Short label for what the fact is about, such as "coffee" or "work hours".',
  }),
  fact: Type.String({
    description: "The fact itself, one sentence, in the language he used.",
  }),
  said: Type.String({
    description:
      "The words this came from, quoted. Required: a fact with no source words cannot be told apart from a guess later.",
  }),
  source: Type.Optional(
    stringEnum(MEMORY_SOURCES, {
      description:
        "user_told when he said it; agent_inference when you concluded it yourself. Defaults to user_told.",
    }),
  ),
  supersede: Type.Optional(
    Type.String({
      description:
        "Id of the current fact this replaces, as shown in your memory list. Omit to add a new fact.",
    }),
  ),
});

export function createMemorySaveTool(opts?: {
  agentSessionKey?: string;
  /** Explicit agent ID override for cron/hook sessions. */
  requesterAgentIdOverride?: string;
}): AnyAgentTool {
  return {
    label: "Memory save",
    name: "memory_save",
    description:
      "Write one durable fact to your own memory so it is in front of you on later turns: a preference, a decision, a commitment, a correction, a fact about his world. Quote what he actually said in said. Pass supersede with the id of the fact this replaces when he changes something he already told you.",
    parameters: MemorySaveToolSchema,
    execute: async (_toolCallId, params) => {
      const raw = params as Record<string, unknown>;
      const cfg = getRuntimeConfig();
      const agentId = resolveSessionAgentIds({
        config: cfg,
        sessionKey: opts?.agentSessionKey,
        agentId: opts?.requesterAgentIdOverride,
      }).sessionAgentId;
      // One store for the install: the agent id is resolved for logging and permissions, not to
      // choose a directory, because EON serves one person.
      const store = memoryStoreFor(resolveStateDir());
      try {
        const outcome = executeMemorySave(store, parseMemorySaveInput(raw));
        return jsonResult({
          action: outcome.action,
          id: outcome.fact.id,
          subject: outcome.fact.subject,
          fact: outcome.fact.fact,
          source: outcome.fact.source,
          replaced: outcome.replaced,
        });
      } catch (error) {
        // Input problems are the model's to fix in the same turn, so they surface as a tool error
        // naming what was wrong rather than as a silent success.
        throw new ToolInputError(error instanceof Error ? error.message : String(error));
      }
    },
  };
}
