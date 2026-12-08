import { expectDefined } from "@openclaw/normalization-core";
import { expect, it, vi } from "vitest";
import type { EonConfig } from "../config/types.eon.js";
import { createPluginToolAllowlist } from "../plugins/tool-grant-allowlist.js";
import "./test-helpers/fast-bash-tools.js";
import "./test-helpers/fast-coding-tools.js";
import "./test-helpers/fast-eon-tools.js";
import { createEonCodingTools } from "./agent-tools.js";
import { prepareConversationCapabilityProfile } from "./conversation-capability-profile.js";
import { createEonTools } from "./eon-tools.js";

it("materializes additive runtime tools while preserving normal deny policy", async () => {
  const createEonToolsMock = vi.mocked(createEonTools);
  createEonToolsMock.mockClear();
  const config: EonConfig = { tools: { profile: "coding", deny: ["workboard_block"] } };

  createEonCodingTools({
    config,
    conversationCapabilityProfile: await prepareConversationCapabilityProfile({
      config,
      runtimePluginToolGrant: {
        pluginId: "workboard",
        toolNames: ["workboard_heartbeat", "workboard_complete"],
      },
    }),
  });

  expect(createEonToolsMock).toHaveBeenCalledTimes(1);
  const options = expectDefined(createEonToolsMock.mock.lastCall?.[0], "tool options");
  expect(options.pluginToolAllowlist).not.toContain("workboard_heartbeat");
  expect(
    createPluginToolAllowlist(options.pluginToolAllowlist).allowsTool(
      "workboard",
      "workboard_heartbeat",
    ),
  ).toBe(true);
  // The grant stays encoded in the allowlist; tool construction learns only its owner.
  expect(options).not.toHaveProperty("runtimePluginToolGrant");
  expect(options).toHaveProperty("runtimePluginToolOwnerId", "workboard");
  expect(options.pluginToolDenylist).toContain("workboard_block");
});
