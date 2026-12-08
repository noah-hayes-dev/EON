import {
  createModelCatalogPresetAppliers,
  type ModelDefinitionConfig,
  type EonConfig,
} from "openclaw/plugin-sdk/provider-onboard";
import { BASETEN_BASE_URL, BASETEN_DEFAULT_MODEL_REF, buildStaticBasetenModels } from "./models.js";

const { applyConfig } = createModelCatalogPresetAppliers<[ModelDefinitionConfig[]]>({
  primaryModelRef: BASETEN_DEFAULT_MODEL_REF,
  resolveParams: (_cfg, catalogModels) => ({
    providerId: "baseten",
    api: "openai-completions",
    baseUrl: BASETEN_BASE_URL,
    catalogModels,
    aliases: [{ modelRef: BASETEN_DEFAULT_MODEL_REF, alias: "DeepSeek V4.1 Flash" }],
  }),
});

/** Applies Baseten's provider catalog and starter model without replacing an explicit primary. */
export const applyBasetenConfig = (cfg: EonConfig) => applyConfig(cfg, buildStaticBasetenModels());

export const applyBasetenSetupConfig = (cfg: EonConfig) =>
  applyConfig(cfg, cfg.models?.mode === "replace" ? buildStaticBasetenModels() : []);
