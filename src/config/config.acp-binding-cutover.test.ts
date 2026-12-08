import { expect, it } from "vitest";
import { EonSchema } from "./zod-schema.js";

it("rejects legacy channel-local ACP bindings", () => {
  const result = EonSchema.safeParse({
    channels: {
      discord: {
        guilds: {
          guild: { channels: { channel: { bindings: { acp: { agentId: "coding" } } } } },
        },
      },
    },
  });
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["channels", "discord", "guilds", "guild", "channels", "channel", "bindings", "acp"],
      }),
    );
  }
});

it("rejects ACP bindings without a concrete peer conversation", () => {
  const result = EonSchema.safeParse({
    bindings: [{ type: "acp", agentId: "coding", match: { channel: "chat-a" } }],
  });
  expect(result.success).toBe(false);
});
