import { expect, it } from "vitest";
import {
  agentHarnessBuildsEonTools,
  agentHarnessExposesEonTools,
} from "./tool-surface.js";

it.each([
  { harness: "openclaw", builds: false, exposes: true },
  { harness: "codex", builds: true, exposes: true },
  { harness: "copilot", builds: true, exposes: true },
  { harness: "custom", builds: false, exposes: false },
])("identifies the $harness tool surface", ({ harness, builds, exposes }) => {
  expect(agentHarnessBuildsEonTools(harness)).toBe(builds);
  expect(agentHarnessExposesEonTools(harness)).toBe(exposes);
});
