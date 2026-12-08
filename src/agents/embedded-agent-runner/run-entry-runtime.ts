import type { EonConfig } from "../../config/types.eon.js";
import { resolveCliRuntimeExecutionProvider } from "../model-runtime-aliases.js";
import { isCliProvider } from "../model-selection.js";

/** Select a candidate's CLI route without reinterpreting a locked harness as a backend. */
export function resolveRunEntryCliRuntime(params: {
  config: EonConfig;
  provider: string;
  model: string;
  agentId: string;
  authProfileId?: string;
  sessionRuntimeOverride?: string;
  pinnedHarnessId?: string;
}) {
  const runtime = params.sessionRuntimeOverride;
  if (runtime) {
    const useCliExecution =
      runtime !== params.pinnedHarnessId && isCliProvider(runtime, params.config);
    return {
      cliExecutionProvider: useCliExecution ? runtime : params.provider,
      useCliExecution,
    };
  }
  const cliExecutionProvider =
    resolveCliRuntimeExecutionProvider({
      provider: params.provider,
      cfg: params.config,
      agentId: params.agentId,
      modelId: params.model,
      authProfileId: params.authProfileId,
    }) ?? params.provider;
  return {
    cliExecutionProvider,
    useCliExecution: isCliProvider(cliExecutionProvider, params.config),
  };
}
