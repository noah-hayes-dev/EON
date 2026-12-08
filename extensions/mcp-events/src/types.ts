import type { EonPluginServiceContext } from "openclaw/plugin-sdk/plugin-entry";
import type { McpEventsConfig } from "./config.js";
import type { McpEventsRuntime } from "./state.js";

type ServiceCron = NonNullable<ReturnType<NonNullable<EonPluginServiceContext["getCron"]>>>;
export type EventSourceSnapshot = Awaited<
  ReturnType<NonNullable<ServiceCron["readEventSources"]>>
>[number];
export type EventCron = Required<Pick<ServiceCron, "readEventSources" | "runEvent">>;
export type McpEventsDependencies = {
  runtime: McpEventsRuntime;
  config: McpEventsConfig;
  scheduler: Pick<
    NonNullable<EonPluginServiceContext["scheduler"]>,
    "signal" | "now" | "schedule" | "beginClose"
  >;
  cron: EventCron;
  prepareSource: NonNullable<EonPluginServiceContext["mcpEvents"]>["prepareSource"];
  logger: EonPluginServiceContext["logger"];
};
