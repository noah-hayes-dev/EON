import { isRecord } from "@openclaw/normalization-core/record-coerce";
import { getSqliteDatabaseAdmissionIdentityForPath } from "../infra/sqlite-database-admission.js";
import {
  readDatabasePathIdentity,
  resolveDatabasePathKeyAsync,
} from "../infra/sqlite-worker-identity.js";
import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { normalizeAgentId } from "../routing/session-key.js";
import { createDeferredCore } from "../shared/deferred.js";
import {
  assertAgentCreationClaimAliases,
  assertAgentCreationClaimCurrent,
  captureAgentCreationClaim,
} from "./agent-creation-claim.js";
import type { EonAgentDatabaseOptions } from "./eon-agent-db-contract.js";
import { registerEonAgentDatabaseAsyncResource } from "./eon-agent-db-resources.js";
import {
  captureEonAgentDatabaseAliasPublication,
  getEonAgentDatabaseValidationForTransfer,
} from "./eon-agent-db-validation-cache.js";
import { resolveEonAgentSqlitePath } from "./eon-agent-db.paths.js";
import type {
  AgentDatabaseRequestExecutionSource,
  EonAgentDatabaseAdmissionExecution,
} from "./eon-agent-execution-admission-contract.js";
import { runEonAgentWorkerWrite } from "./eon-agent-write-admission.js";

/** The existing executor owns cold admission; the native callback retains the SDK handle contract. */
export async function withWorkerAdmission<T>(
  options: EonAgentDatabaseOptions,
  assertCurrent: (() => void) | undefined,
  signal: AbortSignal | undefined,
  run: (preparation: "native" | "worker") => Promise<T>,
  borrowedExecution?: EonAgentDatabaseAdmissionExecution,
  onRegistryChange?: AgentDatabaseRequestExecutionSource["onRegistryChange"],
): Promise<T> {
  const pathname = resolveEonAgentSqlitePath(options);
  assertAgentCreationClaimCurrent(options);
  assertAgentCreationClaimAliases(options);
  const creationClaim = captureAgentCreationClaim(options);
  const agentId = normalizeAgentId(options.agentId);
  const completion = createDeferredCore();
  let revoked = false;
  let releaseExecution: (() => Promise<void>) | undefined;
  const assertAdmission = () => {
    if (revoked) {
      throw new Error("Agent database admission closed during worker preparation");
    }
    assertCurrent?.();
    borrowedExecution?.assertCurrent();
    creationClaim?.assertCurrent();
    signal?.throwIfAborted();
  };
  const resource = {
    agentId,
    path: pathname,
    revoke: () => {
      revoked = true;
    },
    close: () => completion.promise,
  };
  const unregister = registerEonAgentDatabaseAsyncResource(resource, options);
  try {
    const admittedIdentity = borrowedExecution
      ? getSqliteDatabaseAdmissionIdentityForPath(pathname)
      : undefined;
    const identity = admittedIdentity
      ? { ...admittedIdentity, canonicalPath: await resolveDatabasePathKeyAsync(pathname) }
      : await readDatabasePathIdentity(pathname);
    if (borrowedExecution) {
      borrowedExecution.assertCurrent();
      if (borrowedExecution.agentId !== agentId || borrowedExecution.path !== pathname) {
        throw new Error("Agent worker admission differs from its captured execution");
      }
    }
    assertAdmission();
    let publishAlias =
      identity.canonicalPath !== pathname
        ? captureEonAgentDatabaseAliasPublication({
            agentId,
            path: pathname,
            canonicalPath: identity.canonicalPath,
          })
        : undefined;
    const owner = await import("./eon-agent-execution.js");
    assertAdmission();
    // Doctor/maintenance and deletion cleanup retain their local durable owner.
    if (!owner.supportsEonAgentDatabaseExecution(options)) {
      return await run("native");
    }
    let execution: EonAgentDatabaseAdmissionExecution;
    if (borrowedExecution) {
      execution = borrowedExecution;
    } else {
      const captured = await owner.captureEonAgentDatabaseExecutionAsync(
        options,
        identity.key.startsWith("file:")
          ? {
              expectedIdentity: {
                kind: "file",
                physicalIdentity: identity.key.slice("file:".length),
                nativeLocation: identity.canonicalPath,
                birthtime: identity.birthtime,
              },
            }
          : {},
      );
      execution = captured;
      releaseExecution = () => captured.release();
    }
    const source: Parameters<typeof execution.prepare>[0] = {
      assertCurrent: assertAdmission,
      onRegistryChange,
      createAdmission: (binding) => () => ({
        nativeLocations: binding.nativeLocations,
        admission: createSqliteWorkerOperationAdmission((request, grant) => {
          binding.authorize(request);
          assertAdmission();
          if (
            publishAlias &&
            request.stage === "prepare" &&
            isRecord(request.facts) &&
            request.facts.kind === "agent-validation-start"
          ) {
            publishAlias = captureEonAgentDatabaseAliasPublication({
              agentId,
              path: pathname,
              canonicalPath: identity.canonicalPath,
            });
          }
          if (!grant()) {
            throw new Error("Agent database preparation lost its admission");
          }
        }, binding.attachment),
      }),
    };
    await runEonAgentWorkerWrite(options, () => execution.prepare(source, signal));
    assertAdmission();
    publishAlias?.(
      execution.captureGenerationClaim().identity,
      getEonAgentDatabaseValidationForTransfer({
        agentId,
        path: identity.canonicalPath,
        canonicalPath: identity.canonicalPath,
      }),
    );
    return await run("worker");
  } finally {
    try {
      await releaseExecution?.();
    } finally {
      unregister();
      completion.resolve();
    }
  }
}
