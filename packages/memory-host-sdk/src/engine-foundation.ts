// Real workspace contract for memory engine foundation concerns.

export {
  resolveAgentContextLimits,
  resolveAgentDir,
  resolveAgentWorkspaceDir,
  resolveDefaultAgentId,
  resolveSessionAgentId,
} from "./host/eon-runtime-agent.js";
export {
  resolveMemorySearchConfig,
  resolveMemorySearchSyncConfig,
  type ResolvedMemorySearchConfig,
  type ResolvedMemorySearchSyncConfig,
} from "./host/eon-runtime-agent.js";
export { parseDurationMs } from "./host/eon-runtime-config.js";
export { resolveStateDir } from "./host/eon-runtime-config.js";
export { resolveSessionTranscriptsDirForAgent } from "./host/eon-runtime-config.js";
export {
  hasConfiguredSecretInput,
  normalizeResolvedSecretInputString,
} from "./host/eon-runtime-config.js";
export { root } from "./host/eon-runtime-io.js";
export { isPathInside } from "./host/fs-utils.js";
export { createSubsystemLogger } from "./host/eon-runtime-io.js";
export { detectMime } from "./host/eon-runtime-io.js";
export { resolveGlobalSingleton } from "./host/eon-runtime-io.js";
export { onSessionTranscriptUpdate } from "./host/eon-runtime-session.js";
export { splitShellArgs } from "./host/eon-runtime-io.js";
export { runTasksWithConcurrency } from "./host/eon-runtime-io.js";
export {
  shortenHomeInString,
  shortenHomePath,
  resolveUserPath,
  truncateUtf16Safe,
} from "./host/eon-runtime-io.js";
export type { OpenClawConfig } from "./host/eon-runtime-config.js";
export type { SecretInput } from "./host/eon-runtime-config.js";
export type { MemoryCitationsMode } from "./host/eon-runtime-config.js";
export type { MemorySearchConfig } from "./host/eon-runtime-config.js";
