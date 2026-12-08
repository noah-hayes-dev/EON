import { describe, expect, it } from "vitest";
import { buildBackupArchivePath } from "./backup-archive-path-policy.js";

describe("Windows namespace backup archive paths", () => {
  const agent =
    "root/payload/windows/C/Users/Eric/.openclaw/agents/main/agent/eon-agent.sqlite";

  it.each([
    [String.raw`C:\Users\Eric\.openclaw\agents\main\agent\eon-agent.sqlite`, agent],
    [String.raw`\\?\C:\Users\Eric\.openclaw\agents\main\agent\eon-agent.sqlite`, agent],
    ["//./C:/Users/Eric/.openclaw/agents/main/agent/eon-agent.sqlite", agent],
    [
      String.raw`\\?\UNC\server\share\eon-agent.sqlite`,
      "root/payload/posix/server/share/eon-agent.sqlite",
    ],
    [
      String.raw`\\server\share\eon-agent.sqlite`,
      "root/payload/posix/server/share/eon-agent.sqlite",
    ],
    [
      String.raw`\\?\Volume{00000000-0000-0000-0000-000000000001}\agent.sqlite`,
      "root/payload/posix/?/Volume{00000000-0000-0000-0000-000000000001}/agent.sqlite",
    ],
  ])("encodes %s as one portable payload path", (sourcePath, expected) => {
    expect(buildBackupArchivePath("root", sourcePath)).toBe(expected);
  });
});
