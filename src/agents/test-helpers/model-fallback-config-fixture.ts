/** Model-selection config fixtures for fallback and off-catalog routes. */
import type { EonConfig } from "../../config/types.eon.js";

export function createFixtureRouteModels(): EonConfig["models"] {
  return {
    providers: {
      "fixture-route": {
        api: "openai-responses",
        baseUrl: "https://fixture.invalid/v1",
        models: [],
      },
    },
  };
}

export function makeModelFallbackCfg(overrides: Partial<EonConfig> = {}): EonConfig {
  return {
    agents: {
      defaults: {
        model: {
          primary: "openai/gpt-4.1-mini",
          fallbacks: ["anthropic/claude-haiku-3-5"],
        },
      },
    },
    ...overrides,
  } as EonConfig;
}

export function createModelFallbackConfig(primary: string, fallbacks: string[]): EonConfig {
  return {
    agents: {
      defaults: {
        model: { primary, fallbacks },
      },
    },
  };
}

export function createFixtureProviderModels(baseUrl: string): EonConfig["models"] {
  return { providers: { fixture: { api: "openai-completions", baseUrl, models: [] } } };
}
