/**
 * Memory write-back: the instruction that turns "remember this" from a thing the user has to ask
 * for into something the agent does in the turn it hears it.
 *
 * Two backends, in this order:
 * - EON's own store (memory_save, src/agents/memory-store.ts). This is core, file-based, and
 *   present whenever the agent has tools. It is preferred because it works on a machine with no
 *   plugin installed, which is the common case and used to leave this section pointing at tools
 *   that did not exist.
 * - The knowledge extension (knowledge_save_page, knowledge_create_claim, knowledge_correct),
 *   used only when that extension is what actually owns the memory slot.
 *
 * Why this is a prompt section and not a background job: the write tool is already in the agent's
 * hand when it hears the fact. Writing during the turn costs no extra model call, keeps the
 * original wording in front of the agent, and preserves provenance because the record quotes what
 * was said. A separate end-of-turn summariser would cost a call per turn and would be quoting from
 * memory of the conversation rather than from the conversation.
 *
 * The section renders nothing at all when neither backend is available. A prompt that promises a
 * capability the run does not have is worse than a prompt that stays quiet: the agent would tell
 * the user it remembered something and have no way to.
 */
const EON_TOOLS = ["memory_save"] as const;
const PLUGIN_TOOLS = ["knowledge_save_page", "knowledge_create_claim"] as const;

export function buildMemoryWritebackSection(params: { toolNames?: readonly string[] }): string[] {
  const available = new Set((params.toolNames ?? []).map((name) => name.trim()));

  if (EON_TOOLS.every((name) => available.has(name))) {
    return [
      "## Memory Write-Back",
      "When he tells you something durable (a preference, a decision, a commitment, a correction, a fact about his world), write it down with memory_save in the same turn, before you reply.",
      "Quote what he actually said in said. Mark anything you concluded yourself as agent_inference rather than putting it in his mouth. When he replaces something he already told you, pass supersede with that fact's id instead of adding a contradicting one.",
      "Do not ask whether to remember it, and do not wait for a /learn command.",
    ];
  }

  if (!PLUGIN_TOOLS.every((name) => available.has(name))) {
    return [];
  }
  const supersede = available.has("knowledge_correct")
    ? " If he replaces an earlier standing statement, supersede the old claim with knowledge_correct instead of adding a contradicting one."
    : "";
  return [
    "## Memory Write-Back",
    "When he tells you something durable (a preference, a decision, a commitment, a correction, a fact about his world), write it down in the same turn, before you reply.",
    "Use knowledge_save_page for the subject and knowledge_create_claim for the fact, quoting what he actually said. Mark anything you concluded yourself as agent_inference rather than presenting it as his words." +
      supersede,
    "Do not ask whether to remember it, and do not wait for a /learn command.",
  ];
}
