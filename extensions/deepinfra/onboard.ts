import {
  createAliasOnlyPresetAppliers,
  type EonConfig,
} from "openclaw/plugin-sdk/provider-onboard";
import { DEEPINFRA_DEFAULT_MODEL_REF } from "./provider-static-catalog.js";

export function applyDeepInfraConfig(
  cfg: EonConfig,
  modelRef: string = DEEPINFRA_DEFAULT_MODEL_REF,
): EonConfig {
  return createAliasOnlyPresetAppliers({ modelRef, alias: "DeepInfra" }).applyConfig(cfg);
}
