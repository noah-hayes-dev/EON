// Tests queue setting normalization and directive parsing.
import { describe, expect, it } from "vitest";
import type { EonConfig } from "../../../config/types.eon.js";
import { resolveQueueSettingsCore } from "./settings.js";

describe("resolveQueueSettingsCore", () => {
  it.each([
    { name: "inbound defaults", params: { cfg: {} }, mode: "steer" },
    {
      name: "global collect",
      params: { cfg: { messages: { queue: { mode: "collect" } } } },
      mode: "collect",
    },
    {
      name: "channel override before global mode",
      params: {
        cfg: { messages: { queue: { mode: "followup", byChannel: { discord: "collect" } } } },
        channel: "discord",
      },
      mode: "collect",
    },
  ] as const)("resolves $name with the built-in batching defaults", ({ params, mode }) => {
    expect(resolveQueueSettingsCore(params)).toEqual({
      mode,
      debounceMs: 500,
      cap: 20,
      dropPolicy: "summarize",
    });
  });

  it("maps retired persisted session queue modes to compatible modes", () => {
    expect(
      resolveQueueSettingsCore({
        cfg: {} as EonConfig,
        sessionEntry: { sessionId: "test-session", updatedAt: 0, queueMode: "queue" as never },
      }).mode,
    ).toBe("steer");
    expect(
      resolveQueueSettingsCore({
        cfg: {} as EonConfig,
        sessionEntry: {
          sessionId: "test-session",
          updatedAt: 0,
          queueMode: "steer-backlog" as never,
        },
      }).mode,
    ).toBe("followup");
    expect(
      resolveQueueSettingsCore({
        cfg: {} as EonConfig,
        sessionEntry: {
          sessionId: "test-session",
          updatedAt: 0,
          queueMode: "steer+backlog" as never,
        },
      }).mode,
    ).toBe("followup");
  });
});
