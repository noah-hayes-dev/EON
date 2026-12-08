import { resolveStateDir } from "../config/state-dir.js";
import { captureEonStateWorkerContext } from "../state/eon-state-worker-context.js";
import type { EonStateWorkerContext } from "../state/eon-state-worker-context.types.js";
import { isGatewayExternallySupervised } from "./gateway-supervision.js";

export type DeliveryQueueStateContext = {
  stateDir: string;
  workerContext: EonStateWorkerContext;
  supervisorMode?: "external";
};

export function captureDeliveryQueueStateContext(stateDir?: string): DeliveryQueueStateContext {
  const env = resolveDeliveryQueueStateEnv(stateDir);
  return {
    workerContext: captureEonStateWorkerContext({ env }),
    stateDir: resolveStateDir(env),
    ...(isGatewayExternallySupervised(process.env) ? { supervisorMode: "external" as const } : {}),
  };
}

export function resolveDeliveryQueueStateEnv(
  stateDir?: string,
  context?: DeliveryQueueStateContext,
): NodeJS.ProcessEnv {
  return context
    ? {
        ...process.env,
        OPENCLAW_STATE_DIR: context.stateDir,
        // Captured absence must not inherit a later ambient supervisor mode.
        OPENCLAW_SUPERVISOR_MODE: context.supervisorMode,
      }
    : stateDir
      ? { ...process.env, OPENCLAW_STATE_DIR: stateDir }
      : process.env;
}
