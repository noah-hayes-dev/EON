import { warnPluginSdkDeprecation } from "../plugins/sdk-deprecation.js";
import { assembleEonCodingTools } from "./agent-tools.assembly.js";
import type { PluginCodingToolsOptions } from "./agent-tools.options.js";
import { prepareCodingToolAssembly } from "./agent-tools.preparation-sync.js";
import type { AnyAgentTool } from "./agent-tools.types.js";
import { resolveSessionToolListingClientCaps } from "./eon-tools.client-caps.js";
import { withLegacySessionCapabilityRead } from "./subagents/spawn/subagent-session-store-legacy.js";

export {
  createEonCodingToolsAsync,
  createEonCodingToolsInternalAsync,
} from "./agent-tools.async.js";

/** @deprecated Use createEonCodingToolsInternalAsync for runtime construction. */
export function createEonCodingToolsInternal(
  ...args: Parameters<typeof assembleEonCodingTools>
): AnyAgentTool[] {
  return withLegacySessionCapabilityRead(() => {
    const [options, ...rest] = args;
    const listingClientCaps =
      options?.listingClientCaps ?? resolveSessionToolListingClientCaps(options ?? {});
    return prepareCodingToolAssembly(
      assembleEonCodingTools({ ...options, listingClientCaps }, ...rest),
    );
  });
}

/** @deprecated Use createEonCodingToolsAsync to prepare policy through the worker. Supported through 2026-12-31. Removal in the first January 2027 stable release. */
export function createEonCodingTools(options?: PluginCodingToolsOptions): AnyAgentTool[] {
  warnPluginSdkDeprecation({
    family: "tool-surface",
    method: "createEonCodingTools",
    replacement: "await createEonCodingToolsAsync()",
  });
  return createEonCodingToolsInternal({
    ...options,
    unverifiedExecutionPolicy: true,
    readDelegationConfig: undefined,
  });
}
