import type {
  createEonCodingTools,
  createEonCodingToolsAsync,
} from "openclaw/plugin-sdk/agent-harness";
import type {
  AgentHarnessAttemptParamsV2,
  AnyAgentTool,
} from "openclaw/plugin-sdk/agent-harness-runtime";
import { expectTypeOf } from "vitest";

// Retains synchronous harness factories from v2026.9.8 with awaited replacements.
type Host = AgentHarnessAttemptParamsV2["hostCapabilities"];
type SyncHostFactory = NonNullable<Host["createToolSurface"]>;
type AsyncHostFactory = NonNullable<Host["createToolSurfaceAsync"]>;
type PublicOptions = NonNullable<Parameters<typeof createEonCodingTools>[0]>;
type ReleasedHostFactory = (
  options: Omit<PublicOptions, "operationalRunInstance">,
  bindingOptions?: Readonly<{ cwd?: string }>,
) => AnyAgentTool[];
expectTypeOf<SyncHostFactory>().toExtend<ReleasedHostFactory>();
expectTypeOf<ReleasedHostFactory>().toExtend<SyncHostFactory>();
expectTypeOf<Parameters<AsyncHostFactory>>().toEqualTypeOf<Parameters<SyncHostFactory>>();
expectTypeOf<ReturnType<AsyncHostFactory>>().toEqualTypeOf<Promise<AnyAgentTool[]>>();
expectTypeOf<ReturnType<typeof createEonCodingTools>>().toEqualTypeOf<AnyAgentTool[]>();
expectTypeOf<Parameters<typeof createEonCodingToolsAsync>>().toEqualTypeOf<
  Parameters<typeof createEonCodingTools>
>();
expectTypeOf<ReturnType<typeof createEonCodingToolsAsync>>().toEqualTypeOf<
  Promise<AnyAgentTool[]>
>();
