import { flushCompileCache } from "node:module";
import { fileURLToPath } from "node:url";
import { resolveEonCliRespawn } from "./cli-invocation.mjs";
import {
  enableEonCompileCache,
  resolveEonCompileCacheDirectory,
  resolveEonCompileCacheRespawnEnv,
} from "./node-compile-cache.mjs";

const directory = resolveEonCompileCacheDirectory({
  installRoot: fileURLToPath(new URL(".", import.meta.url)),
  prewarm: true,
});
const respawnEnv = resolveEonCompileCacheRespawnEnv({ directory });
if (respawnEnv) {
  const { runRespawnedChild } = await import("./node-runtime-recovery.mjs");
  await runRespawnedChild(
    resolveEonCliRespawn({
      entryPath: fileURLToPath(import.meta.url),
      execArgv: [],
      args: [],
      env: respawnEnv,
    }),
  );
} else if (directory) {
  enableEonCompileCache({ directory });
  // Import only: do not start a Gateway or read its configuration/state.
  await import("./dist/gateway-prewarm.js");
  flushCompileCache();
}
