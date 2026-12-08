// Tests OpenClaw execution environment construction.
import { describe, expect, it } from "vitest";
import { deleteTestEnvValue, setTestEnvValue } from "../test-utils/env.js";
import {
  ensureEonExecMarkerOnProcess,
  markEonExecEnv,
  OPENCLAW_CLI_ENV_VAR,
} from "./eon-exec-env.js";

const OPENCLAW_CLI_ENV_VALUE = "1";

describe("markEonExecEnv", () => {
  it("returns a cloned env object with the exec marker set", () => {
    const env = { PATH: "/usr/bin", OPENCLAW_CLI: "0" };
    const marked = markEonExecEnv(env);

    expect(marked).toEqual({
      PATH: "/usr/bin",
      OPENCLAW_CLI: OPENCLAW_CLI_ENV_VALUE,
    });
    expect(marked).not.toBe(env);
    expect(env.OPENCLAW_CLI).toBe("0");
  });
});

describe("ensureEonExecMarkerOnProcess", () => {
  it("overwrites an existing marker on the provided process env", () => {
    const env = { PATH: "/usr/bin", [OPENCLAW_CLI_ENV_VAR]: "0" };
    expect(ensureEonExecMarkerOnProcess(env)).toBe(env);
    expect(env[OPENCLAW_CLI_ENV_VAR]).toBe(OPENCLAW_CLI_ENV_VALUE);
  });

  it("defaults to mutating process.env when no env object is provided", () => {
    const previous = process.env[OPENCLAW_CLI_ENV_VAR];
    deleteTestEnvValue(OPENCLAW_CLI_ENV_VAR);

    try {
      expect(ensureEonExecMarkerOnProcess()).toBe(process.env);
      expect(process.env[OPENCLAW_CLI_ENV_VAR]).toBe(OPENCLAW_CLI_ENV_VALUE);
    } finally {
      if (previous === undefined) {
        deleteTestEnvValue(OPENCLAW_CLI_ENV_VAR);
      } else {
        setTestEnvValue(OPENCLAW_CLI_ENV_VAR, previous);
      }
    }
  });
});
