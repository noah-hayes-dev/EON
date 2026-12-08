import type { EonConfig } from "../config/types.eon.js";
import type { PluginCache } from "./plugin-cache.types.js";
import type { PluginMetadataSnapshot } from "./plugin-metadata-snapshot.types.js";

export type PluginMetadataSnapshotCandidate = {
  snapshot: PluginMetadataSnapshot | undefined;
  configFingerprint: string | undefined;
  envFingerprint?: string;
  defaultDiscoveryCompatible?: boolean;
  compatibleConfigFingerprints?: readonly string[];
  hasConfigIdentity?: (config: EonConfig) => boolean;
  immutableRuntimeGeneration?: boolean;
};

export type ScopedPluginMetadataSnapshot = PluginMetadataSnapshotCandidate & {
  snapshot: PluginMetadataSnapshot;
  cache: PluginCache;
  metadata: PluginCache["metadata"];
  parent?: ScopedPluginMetadataSnapshot;
};
