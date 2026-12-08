import type { DomainScope } from "../../state/eon-state-worker-store.types.js";

export function workerCredential(credentialHash = "b".repeat(43), sessionId: string | null = null) {
  return { credentialHash, sessionId, rpcSetVersion: 1, expiresAtMs: 2_000 };
}

export function workerReadyPatch(leaseId: string, nodeDeviceId: string) {
  return {
    leaseId,
    nodeDeviceId,
    sharedHost: false,
    bootstrapReceipt: {
      bundleHash: "a".repeat(64),
      eonVersion: "test",
      protocolFeatures: [],
    },
    credential: workerCredential(),
  };
}
export function interceptWorkerExecution(
  actual: typeof import("../../state/eon-state-worker-store.js"),
  wrap: (scope: DomainScope) => DomainScope["execute"],
) {
  return {
    ...actual,
    runEonStateWorkerOperation: (
      ...[context, operation, options]: Parameters<typeof actual.runEonStateWorkerOperation>
    ) =>
      actual.runEonStateWorkerOperation(
        context,
        (scope) => operation({ execute: wrap(scope) }),
        options,
      ),
  };
}
