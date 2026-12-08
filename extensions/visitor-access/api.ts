import type { EonPluginApi } from "openclaw/plugin-sdk/plugin-entry";

export {
  buildPluginConfigSchema,
  definePluginEntry,
  type AnyAgentTool,
  type EonPluginApi,
  type EonPluginToolContext,
  type PluginLogger,
} from "openclaw/plugin-sdk/plugin-entry";
export type { PluginStateKeyedStore } from "openclaw/plugin-sdk/plugin-state-runtime";
export { createPluginRuntimeStore, type PluginRuntime } from "openclaw/plugin-sdk/runtime-store";

export type PluginGatewayAccessAuthority = NonNullable<
  ReturnType<Parameters<EonPluginApi["registerGatewayAccessPolicy"]>[0]["authorize"]>
>;

export type VisitorGrantLifetime = Parameters<
  Extract<
    Parameters<EonPluginApi["registerGatewayAccessPolicy"]>[0],
    { version: 2 }
  >["bindLifetime"]
>[0];

export type VisitorGrantStopOutcome = Awaited<ReturnType<VisitorGrantLifetime["terminateGrant"]>>;
