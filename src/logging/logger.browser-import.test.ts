// Logger browser import tests cover safe import behavior in browser-like runtimes.
import { importFreshModule } from "openclaw/plugin-sdk/test-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";

type LoggerModule = typeof import("./logger.js");

const originalGetBuiltinModule = (
  process as NodeJS.Process & { getBuiltinModule?: (id: string) => unknown }
).getBuiltinModule;

async function importLoggerWithMockedTempResolver(params?: {
  nodeFsAvailable?: boolean;
  resolvePreferredEonTmpDir?: ReturnType<typeof vi.fn>;
}): Promise<{
  module: LoggerModule;
  resolvePreferredEonTmpDir: ReturnType<typeof vi.fn>;
}> {
  vi.resetModules();
  const resolvePreferredEonTmpDir =
    params?.resolvePreferredEonTmpDir ??
    vi.fn(() => {
      throw new Error("resolvePreferredEonTmpDir should not run during browser-safe import");
    });

  vi.doMock("../infra/tmp-eon-dir.js", async () => {
    const actual = await vi.importActual<typeof import("../infra/tmp-eon-dir.js")>(
      "../infra/tmp-eon-dir.js",
    );
    return {
      ...actual,
      resolvePreferredEonTmpDir,
    };
  });

  Object.defineProperty(process, "getBuiltinModule", {
    configurable: true,
    value: params?.nodeFsAvailable ? (id: string) => (id === "fs" ? {} : undefined) : undefined,
  });

  const module = await importFreshModule<LoggerModule>(
    import.meta.url,
    `./logger.js?scope=${params?.nodeFsAvailable ? "node-safe" : "browser-safe"}`,
  );
  return { module, resolvePreferredEonTmpDir };
}

describe("logging/logger import", () => {
  afterEach(() => {
    vi.doUnmock("../infra/tmp-eon-dir.js");
    Object.defineProperty(process, "getBuiltinModule", {
      configurable: true,
      value: originalGetBuiltinModule,
    });
  });

  it("does not qualify a file when constructing a silent logger", async () => {
    const resolvePreferredEonTmpDir = vi.fn(() => {
      throw new Error("unexpected temp resolution");
    });
    const { module } = await importLoggerWithMockedTempResolver({
      nodeFsAvailable: true,
      resolvePreferredEonTmpDir,
    });

    expect(resolvePreferredEonTmpDir).not.toHaveBeenCalled();

    module.applyLoggingConfig(undefined);
    try {
      expect(module.getLogger().info("silent log")).toBeUndefined();
      expect(resolvePreferredEonTmpDir).not.toHaveBeenCalled();
    } finally {
      module.resetLogger();
    }
  });

  it("disables file logging when imported in a browser-like environment", async () => {
    const { module, resolvePreferredEonTmpDir } = await importLoggerWithMockedTempResolver();

    expect(await module.getResolvedLoggerSettings()).toStrictEqual({
      level: "silent",
      file: "/tmp/openclaw/openclaw.log",
      maxFileBytes: 100 * 1024 * 1024,
    });
    expect(module.isFileLogLevelEnabled("info")).toBe(false);
    expect(module.getLogger().info("browser-safe")).toBeUndefined();
    expect(resolvePreferredEonTmpDir).not.toHaveBeenCalled();
  });
});
