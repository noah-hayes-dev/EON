import { onTestFinished, vi } from "vitest";
import type { createEonCodingToolsInternalAsync } from "../../../agents/agent-tools.async.js";
import type { createEonCodingToolsInternal } from "../../../agents/agent-tools.js";

type ToolsFactory = typeof createEonCodingToolsInternal;
let createTools: typeof createEonCodingToolsInternalAsync | undefined;
const factories = new Map<string, ToolsFactory>();

/** Substitutes construction while preserving the real host's private authority and bindings. */
export async function setHostToolFactoryForTest(
  params: { runId: string },
  factory: ToolsFactory,
): Promise<void> {
  const agentTools = await import("../../../agents/agent-tools.async.js");
  const actual = (createTools ??= agentTools.createEonCodingToolsInternalAsync);
  factories.set(params.runId, factory);
  const spy = vi
    .spyOn(agentTools, "createEonCodingToolsInternalAsync")
    .mockImplementation(async (...args) => {
      const runFactory = args[0]?.runId ? factories.get(args[0].runId) : undefined;
      return runFactory ? runFactory(args[0], args[1], args[2], args[3]) : await actual(...args);
    });
  onTestFinished(() => {
    factories.clear();
    spy.mockRestore();
  });
}
