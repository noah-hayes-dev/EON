// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildEonToolFallbackText } from "./prompt-surface.js";

describe("buildEonToolFallbackText", () => {
  it("does not invent tool names when the structured list is unavailable", () => {
    const text = buildEonToolFallbackText({
      surface: "eon_main",
    });

    expect(text).toMatch(/\S/);
    expect(text).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  });
});
