import type { EonConfig } from "../config/types.eon.js";
import { prepareAgentToolSurfacePresentation } from "./tool-surface-plan.js";

export function createToolSurfacePresentationForTest(
  config: EonConfig = { tools: { codeMode: false, toolSearch: false } },
) {
  return prepareAgentToolSurfacePresentation({
    config,
    toolsEnabled: true,
    isRawModelRun: false,
    forceDirectMessageTool: false,
  });
}
