import type { EonConfig } from "../config/types.eon.js";
import { planEonModelsJson, type PreparedModelsConfigContext } from "./models-config.plan.js";

type PreparedPlanParams = Parameters<typeof planEonModelsJson>[0];
type FlatPreparedContext = Omit<
  PreparedModelsConfigContext,
  "discoveryAuthConfig" | "sourceConfigForSecrets" | "envFingerprint"
> & {
  discoveryAuthConfig?: EonConfig;
  sourceConfigForSecrets?: EonConfig;
};
type PlanParams = Omit<PreparedPlanParams, "context" | "existingRaw" | "existingParsed"> &
  FlatPreparedContext & {
    existingRaw?: string;
    existingParsed?: unknown;
  };

export function planModelsJsonForTest(params: PlanParams) {
  const {
    authStore,
    existingRaw = "",
    existingParsed = null,
    pluginCatalogs,
    ...contextParams
  } = params;
  return planEonModelsJson({
    context: {
      ...contextParams,
      discoveryAuthConfig: params.discoveryAuthConfig ?? params.cfg,
      sourceConfigForSecrets: params.sourceConfigForSecrets ?? params.cfg,
      envFingerprint: params.env,
    },
    ...(authStore ? { authStore } : {}),
    existingRaw,
    existingParsed,
    ...(pluginCatalogs ? { pluginCatalogs } : {}),
  });
}
