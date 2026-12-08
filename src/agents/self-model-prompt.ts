/**
 * EON's self-model: a section assembled at prompt time from state the agent can actually read.
 *
 * The point is not encouragement, it is accuracy. Every line below is either a fact passed in from
 * live runtime state or an explicit statement that the fact is not readable from here. The second
 * kind matters as much as the first: an agent that knows the shape of its own blind spots stops
 * promising things it cannot do.
 *
 * Readable today, from values the prompt builder already holds:
 * - the model it is running on, and the provider when the model id carries one
 * - the channel this turn arrived on, and the channels that can reach the user
 * - the tools it can call, by name
 * - its working directory, agent workspace and memory file location, and whether it is sandboxed
 *
 * Not readable today, and therefore stated as not readable rather than estimated:
 * - remaining quota on the account, and which account is billed
 * - its own recent run history, including the lesson recorded from the last failure
 * Those two need a state source wired into the prompt builder; until then the section says so,
 * which is the honest form of the same requirement.
 */
export type SelfModelParams = {
  /** Runtime model id, such as `openai/gpt-5.6-luna`. */
  model?: string;
  /** Channel this turn arrived on, when the runtime reports one. */
  channel?: string;
  /** Channels that can deliver a message to the user. */
  deliverableChannels?: readonly string[];
  /** Tool names callable in this run. */
  toolNames?: readonly string[];
  /** Agent workspace, which also holds the memory files. */
  workspaceDir: string;
  /** Working directory when it differs from the workspace. */
  runtimeCwd?: string;
  sandboxed: boolean;
};

const MAX_LISTED_TOOLS = 20;

function deriveProvider(model?: string): string | undefined {
  const trimmed = model?.trim();
  if (!trimmed) {
    return undefined;
  }
  const separator = trimmed.indexOf("/");
  return separator > 0 ? trimmed.slice(0, separator) : undefined;
}

function listOrNone(values: readonly string[] | undefined, empty: string): string {
  const cleaned = (values ?? []).map((value) => value.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(", ") : empty;
}

export function buildSelfModelSection(params: SelfModelParams): string[] {
  const model = params.model?.trim();
  const provider = deriveProvider(model);
  const tools = (params.toolNames ?? []).map((name) => name.trim()).filter(Boolean);
  const listedTools =
    tools.length > MAX_LISTED_TOOLS
      ? `${tools.slice(0, MAX_LISTED_TOOLS).join(", ")}, and ${tools.length - MAX_LISTED_TOOLS} more`
      : tools.join(", ");
  const workspace = params.workspaceDir?.trim();
  const cwd = params.runtimeCwd?.trim();

  return [
    "## Self Model",
    "What you can see about yourself right now, from live state. Where a fact is not readable it says so; say the same rather than estimating.",
    "- You serve one person: Noah Hayes. No second user, no tenant, no fleet; a config shaped like one is legacy.",
    `- Model: ${model || "not reported by the runtime"}${
      model && !provider ? " (the id carries no provider prefix)" : ""
    }${provider ? ` (provider: ${provider})` : ""}`,
    `- This turn arrived on: ${params.channel?.trim() || "not reported"}`,
    `- Channels that can deliver to the user: ${listOrNone(params.deliverableChannels, "none wired")}`,
    `- Tools you can call: ${tools.length}${listedTools ? ` - ${listedTools}` : ""}`,
    cwd && workspace && cwd !== workspace
      ? `- Working directory: ${cwd}; agent workspace and memory files: ${workspace} (MEMORY.md)`
      : `- Workspace and memory files: ${workspace || cwd || "unknown"} (MEMORY.md)`,
    `- Sandboxed: ${params.sandboxed ? "yes" : "no"}`,
    "- Not readable from here: remaining quota, which account is billed, your own past run outcomes and the lesson from the last failure. When one of those matters, say you cannot read it instead of estimating a number.",
    "Before you end the turn, check three things and fix them in the same turn or say them: did you claim something works without checking it live; did you ask something you could have checked yourself; did you leave a task half done without saying so.",
  ];
}
