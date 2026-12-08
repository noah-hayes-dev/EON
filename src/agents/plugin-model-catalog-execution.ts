import { stat } from "node:fs/promises";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { createSessionWorkerExecutionSource } from "../config/sessions/session-worker-execution-source.js";
import { resolveStateDir } from "../config/state-dir.js";
import { runtimeProcessEntrypoints } from "../infra/runtime-process-entrypoints.js";
import { resolveRuntimeWorkerUrl } from "../infra/runtime-worker-url.js";
import { getArtifactPreservingSqliteRead } from "../infra/sqlite-snapshot-source.js";
import {
  assertDatabaseFileIdentity,
  readDatabasePathIdentity,
} from "../infra/sqlite-worker-identity.js";
import type { SqliteWorkerStore } from "../infra/sqlite-worker-store.js";
import type { EonAgentDatabaseOptions } from "../state/eon-agent-db-contract.js";
import { registerEonAgentDatabaseAsyncResource } from "../state/eon-agent-db-resources.js";
import { captureEonAgentDatabaseExecutionAsync } from "../state/eon-agent-execution.js";
import {
  openEonAgentSqliteWorkerStore,
  type EonAgentSqliteWorkerStore,
} from "../state/eon-agent-worker-store.js";
import { runEonAgentWorkerWrite } from "../state/eon-agent-write-admission.js";
import { resolveEonStateSqlitePath } from "../state/eon-state-db.paths.js";
import { captureEonStateReadContext } from "../state/eon-state-worker-context.js";
import {
  resolveAuthProfileDatabaseOwnerId,
  resolveAuthProfileDatabasePath,
} from "./auth-profiles/sqlite.js";
import { readPluginModelCatalogsInWorker } from "./plugin-model-catalog-read.js";
import type { PersistedPluginModelCatalog } from "./plugin-model-catalog-read.types.js";
import type { PluginModelCatalogCredentialOperations } from "./plugin-model-catalog.worker.js";

/** The canonical executor owns preparation, publication, and custody settlement. */
export async function withPluginModelCatalogWorker<T>(
  options: EonAgentDatabaseOptions,
  prepare: boolean,
  operation: (
    scope: Pick<SqliteWorkerStore<PluginModelCatalogCredentialOperations>, "execute">,
  ) => Promise<T>,
): Promise<T> {
  const execution = await captureEonAgentDatabaseExecutionAsync(options);
  let worker: EonAgentSqliteWorkerStore<PluginModelCatalogCredentialOperations> | undefined;
  try {
    if (prepare) {
      await runEonAgentWorkerWrite(options, () =>
        execution.prepare(
          createSessionWorkerExecutionSource(
            () => execution.assertCurrent(),
            "Catalog database preparation authority expired",
          ),
        ),
      );
    }
    worker = await openEonAgentSqliteWorkerStore<PluginModelCatalogCredentialOperations>(
      options,
      { execution },
      {
        moduleUrl: resolveRuntimeWorkerUrl(runtimeProcessEntrypoints.pluginModelCatalogCredentials),
        input: undefined,
      },
    );
    return await worker.run(operation, () => execution.assertCurrent());
  } finally {
    try {
      await worker?.close();
    } finally {
      await execution.release();
    }
  }
}

/** Preparation retains read authority through worker settlement, without admitting a writer. */
export async function loadPersistedPluginModelCatalogs(
  agentDir: string,
  pluginIds?: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
): Promise<PersistedPluginModelCatalog[]> {
  if (pluginIds?.length === 0) {
    return [];
  }
  const env = cloneEnvWithPlatformSemantics(environment);
  const options = {
    agentId: resolveAuthProfileDatabaseOwnerId(agentDir),
    path: resolveAuthProfileDatabasePath(agentDir),
    env,
  };
  const root = captureEonStateReadContext(resolveEonStateSqlitePath(env));
  const controller = new AbortController();
  let reading: Promise<PersistedPluginModelCatalog[]> | undefined;
  const revoke = () => controller.abort(new Error("Plugin catalog read owner was revoked"));
  const close = async () => {
    revoke();
    await reading?.catch(() => undefined);
  };
  const assertCurrent = () => {
    controller.signal.throwIfAborted();
    root.admission.assertCurrent();
    root.maintenanceScope?.assertAdmission();
  };
  const unregisterAgent = registerEonAgentDatabaseAsyncResource({ ...options, revoke, close });
  try {
    reading = (async () => {
      const identity = await readDatabasePathIdentity(options.path);
      assertCurrent();
      if (!identity.key.startsWith("file:")) {
        return [];
      }
      const inspection = getArtifactPreservingSqliteRead(options.path);
      const catalogs = await readPluginModelCatalogsInWorker(
        {
          ...options,
          path: inspection?.canonicalPath ?? options.path,
          expectedIdentity: inspection,
          env: { ...env, OPENCLAW_STATE_DIR: resolveStateDir(env) },
          pluginIds: pluginIds && [...pluginIds],
        },
        controller.signal,
      );
      assertDatabaseFileIdentity(await stat(options.path, { bigint: true }), identity);
      assertCurrent();
      return catalogs;
    })();
    return await reading;
  } finally {
    unregisterAgent();
  }
}
