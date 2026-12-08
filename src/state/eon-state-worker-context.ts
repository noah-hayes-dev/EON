import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { cloneEnvWithPlatformSemantics } from "../config/config-env-vars.js";
import { resolveStateDir } from "../config/state-dir.js";
import type { DatabasePathIdentity } from "../infra/sqlite-worker-identity.js";
import { isStateDatabaseReadAdmissionInvalidatedError } from "./eon-state-db-async-lifecycle.js";
import {
  captureEonStateDatabaseReadAdmission,
  eonStateDatabaseCache,
} from "./eon-state-db-cache.js";
import { resolveEonStateSqlitePath } from "./eon-state-db.paths.js";
import {
  captureEonStateReadContextWithAdmission,
  captureEonStateReadWorkerContextWithAdmission,
  captureEonStateWorkerContextWithAdmission,
} from "./eon-state-worker-context.capture.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";

export type EonStateReadContext = ReturnType<
  typeof captureEonStateReadContextWithAdmission
>;

/** Capture read authority without constructing a worker environment. */
export function captureEonStateReadContext(
  pathname = resolveEonStateSqlitePath(),
  preparedIdentity?: DatabasePathIdentity,
): EonStateReadContext {
  return captureEonStateReadContextWithAdmission(
    pathname,
    captureEonStateDatabaseReadAdmission,
    eonStateDatabaseCache.getKnownEonStateDatabaseIdentity,
    preparedIdentity,
  );
}

/** Read-only workers need resolved runtime facts, not the initialization environment. */
export function captureEonStateReadWorkerContext(
  options: { path?: string; env?: NodeJS.ProcessEnv } = {},
): EonStateWorkerContext {
  return captureEonStateReadWorkerContextWithAdmission(
    options,
    captureEonStateDatabaseReadAdmission,
    eonStateDatabaseCache.getKnownEonStateDatabaseIdentity,
  );
}

/** Resident readers retain their source and schema policy without re-admitting each publication. */
export function prepareEonStateReadSource(input: { path: string; env?: NodeJS.ProcessEnv }) {
  const env = cloneEnvWithPlatformSemantics(input.env ?? process.env);
  env.OPENCLAW_STATE_DIR = resolveStateDir(env);
  const options = { path: path.resolve(input.path), env };
  const inSourceContext = AsyncLocalStorage.snapshot();
  const original = captureEonStateReadContext(options.path);
  let context = original;
  let worker: EonStateWorkerContext | undefined;

  const refresh = () => {
    original.maintenanceScope?.assertAdmission();
    if (!original.admission.identity.key.startsWith("file:")) {
      original.admission.assertCurrent();
    }
    const next = captureEonStateReadContext(options.path);
    const source = original.admission.identity;
    if (
      next.admission.identity.key !== source.key ||
      next.admission.identity.birthtime !== source.birthtime ||
      next.maintenanceScope !== original.maintenanceScope ||
      next.existingSchemaPath !== original.existingSchemaPath ||
      next.gatewayServiceInstallation !== original.gatewayServiceInstallation
    ) {
      throw new Error("Prepared state read source changed before read admission");
    }
    return (context = next);
  };
  const current = () => {
    context.maintenanceScope?.assertAdmission();
    try {
      context.admission.assertCurrent();
      if (context.admission.identity.key.startsWith("file:")) {
        return context;
      }
    } catch (error) {
      if (!isStateDatabaseReadAdmissionInvalidatedError(error)) {
        throw error;
      }
    }
    return inSourceContext(refresh);
  };
  const prepareWorker = () => {
    const next = refresh();
    worker ??= captureEonStateWorkerContext(options);
    if (worker.admission !== next.admission) {
      worker = { ...worker, ...next };
    }
    return worker;
  };
  return {
    current,
    workerContext: () => inSourceContext(prepareWorker),
    withCurrent<T>(consume: (context: EonStateWorkerContext) => T): T {
      return inSourceContext(() => consume(prepareWorker()));
    },
  };
}

export function captureEonStateWorkerContext(
  options: Parameters<typeof captureEonStateWorkerContextWithAdmission>[0] = {},
): EonStateWorkerContext {
  return captureEonStateWorkerContextWithAdmission(
    options,
    captureEonStateDatabaseReadAdmission,
    eonStateDatabaseCache.getKnownEonStateDatabaseIdentity,
  );
}
