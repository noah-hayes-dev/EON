// The bundled handler and diagnostics read the same declared extra files.
import { resolveExtraBootstrapPatterns } from "../../../agents/workspace-bootstrap-policy.js";
import { loadExtraBootstrapFilesWithDiagnostics } from "../../../agents/workspace.js";
import type { EonConfig } from "../../../config/types.eon.js";
export async function loadDeclaredExtraBootstrapFiles(params: {
  config: EonConfig | undefined;
  workspaceDir: string;
}): ReturnType<typeof loadExtraBootstrapFilesWithDiagnostics> {
  const patterns = resolveExtraBootstrapPatterns(params.config);
  if (patterns.length === 0) {
    return { files: [], diagnostics: [] };
  }
  return loadExtraBootstrapFilesWithDiagnostics(params.workspaceDir, patterns);
}
