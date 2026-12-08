/** Whether a plugin harness constructs OpenClaw tools inside its runtime. */
export function agentHarnessBuildsEonTools(harnessId: string): boolean {
  return harnessId === "codex" || harnessId === "copilot";
}

export function agentHarnessExposesEonTools(harnessId: string): boolean {
  return harnessId === "openclaw" || agentHarnessBuildsEonTools(harnessId);
}
