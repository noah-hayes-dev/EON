import type { AgentPromptSurfaceKind } from "./types.js";

/** Normalizes legacy prompt surface names to current OpenClaw surface names. */
export function normalizeAgentPromptSurfaceKind(
  surface: AgentPromptSurfaceKind,
): AgentPromptSurfaceKind {
  return surface === "pi_main" ? "eon_main" : surface;
}

/** True when a prompt surface targets the main OpenClaw prompt. */
export function isEonMainPromptSurface(surface: AgentPromptSurfaceKind): boolean {
  return normalizeAgentPromptSurfaceKind(surface) === "eon_main";
}
