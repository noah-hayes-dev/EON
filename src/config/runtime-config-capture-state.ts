import { freezeJsonSnapshot } from "../shared/immutable-data.js";
import { cloneConfigWithResolutionFacts } from "./resolution-facts.js";
import { runtimeConfigPublication } from "./runtime-config-publication.js";
import type { EonConfig } from "./types.eon.js";

type RuntimeConfigCapture = Readonly<{
  source: EonConfig;
  origin: EonConfig;
  /** Explicit live readers retain the owner selected before preparation yields. */
  runtimeOwned: boolean;
}>;

const captures = new WeakMap<EonConfig, RuntimeConfigCapture>();

export function getRuntimeConfigCapture(
  config: EonConfig | undefined,
): RuntimeConfigCapture | undefined {
  return config ? captures.get(config) : undefined;
}

const publishedSources = new WeakMap<EonConfig, EonConfig>();

/**
 * Record the authored source last published with a runtime config object, without cloning it.
 * Holders of an older generation then project their own source, not a newer one. Unlike a
 * capture, the config stays mutable: callers that need an isolated pair still capture it.
 */
export function recordPublishedRuntimeConfigSource(
  config: EonConfig,
  source: EonConfig,
): void {
  publishedSources.set(config, source);
}

export function getPublishedRuntimeConfigSource(
  config: EonConfig | undefined,
): EonConfig | undefined {
  return config ? publishedSources.get(config) : undefined;
}

/** Freeze a selected runtime/source pair before its publication owner yields. */
export function captureRuntimeConfigWithSource(
  config: EonConfig,
  source: EonConfig,
  runtimeOwner = runtimeConfigPublication.current?.config,
): EonConfig {
  const clone = (value: EonConfig) =>
    freezeJsonSnapshot(cloneConfigWithResolutionFacts(value));
  const captured = clone(config);
  const capturedSource = source === config ? captured : clone(source);
  captures.set(captured, {
    source: capturedSource,
    origin: config,
    runtimeOwned: config === runtimeOwner,
  });
  if (capturedSource !== captured) {
    captures.set(capturedSource, {
      source: capturedSource,
      origin: source,
      runtimeOwned: source === runtimeOwner,
    });
  }
  return captured;
}

export type CapturedRuntimeConfigRead = { config: EonConfig; env: NodeJS.ProcessEnv };
