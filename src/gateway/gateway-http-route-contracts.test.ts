import { describe, expect, it } from "vitest";
import { classifyNodeWorkspaceTransferPath } from "./gateway-http-route-contracts.js";

describe("classifyNodeWorkspaceTransferPath", () => {
  it.each([
    ["/__eon__/worker-transfer", "namespace"],
    ["/__eon__/worker-transfer/v1/environments/worker%3A1/blobs/abc", "namespace"],
    ["/__eon__/worker-transfer-other", "outside"],
  ] as const)("classifies %s as %s", (pathname, expected) => {
    expect(classifyNodeWorkspaceTransferPath(pathname)).toBe(expected);
  });
});
