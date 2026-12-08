// Canonical MCP OAuth session state. Legacy JSON import belongs to doctor only.
import type { SqliteWorkerCommand } from "../infra/sqlite-worker-contract.js";
import {
  createSqliteWorkerWriteAdmission,
  type SqliteWorkerStore,
} from "../infra/sqlite-worker-store.js";
import { executeExistingEonStateRead } from "../state/eon-state-db-readonly.js";
import type { EonStateAsyncLeaseContext } from "../state/eon-state-lease-context.js";
import { runWithEonStateLeaseWorker } from "../state/eon-state-lease-worker-operation.js";
import {
  withEonStateLeaseWorkerAdmission,
  type EonStateLeaseWorkerAuthority,
} from "../state/eon-state-lease-worker-owner.js";
import type { EonStateLeaseIdentity } from "../state/eon-state-lease.types.js";
import { captureEonStateWorkerContext } from "../state/eon-state-worker-context.js";
import type { EonStateWorkerContext } from "../state/eon-state-worker-context.types.js";
import type { EonStateWorkerOperations } from "../state/eon-state-worker-contract.js";
import {
  executeEonStateWorker,
  runEonStateWorkerOperation,
} from "../state/eon-state-worker-store.js";
import { isMcpOAuthAuthorizationReceipt } from "./mcp-oauth-authorization-facts.js";
import {
  projectMcpOAuthCredentialsStatus,
  type McpOAuthPrincipalStatus,
} from "./mcp-oauth-status.js";
import { retainMcpOAuthAuthorizationState } from "./mcp-oauth-store.authorization.js";
import type { McpOAuthReadOnlyOperations } from "./mcp-oauth-store.kernel.js";
import type { McpOAuthStore, McpOAuthMutation } from "./mcp-oauth-store.types.js";
export type { McpOAuthStore } from "./mcp-oauth-store.types.js";

export type McpOAuthStoreWriteOptions = {
  storeKey: string;
  lease: EonStateAsyncLeaseContext;
  context: EonStateWorkerContext;
};

function readExisting<Command extends SqliteWorkerCommand<McpOAuthReadOnlyOperations>>(
  context: EonStateWorkerContext,
  command: Command,
) {
  return executeExistingEonStateRead(
    { path: context.admission.databasePath, env: context.environment },
    command,
    { context },
  );
}

/** Read canonical state, opening the writable lifecycle when runtime owns it. */
export async function readMcpOAuthStore(
  storeKey: string,
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<McpOAuthStore> {
  return executeEonStateWorker(context, { type: "mcpOAuth.read", input: storeKey });
}

/** Read status state without creating or repairing the shared database. */
export async function readMcpOAuthStoreReadOnly(
  storeKey: string,
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<McpOAuthStore> {
  const result = await readExisting(context, { type: "mcpOAuth.readOnly", input: storeKey });
  return result?.value ?? {};
}

export async function readMcpOAuthStoreStatuses(
  storeKeys: readonly string[],
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<McpOAuthPrincipalStatus[]> {
  if (storeKeys.length === 0) {
    return [];
  }
  const result = await readExisting(context, { type: "mcpOAuth.statuses", input: [...storeKeys] });
  return result?.value ?? storeKeys.map(() => projectMcpOAuthCredentialsStatus({}));
}

/** List canonical store keys matching one server/principal prefix without creating state. */
export async function listMcpOAuthStoreKeysByPrefix(
  prefix: string,
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<string[]> {
  const result = await readExisting(context, { type: "mcpOAuth.keys", input: prefix });
  return result?.value ?? [];
}

export async function countMcpOAuthStorePrincipals(prefix: string): Promise<number> {
  const context = captureEonStateWorkerContext();
  const result = await readExisting(context, { type: "mcpOAuth.countPrincipals", input: prefix });
  return result?.value ?? 0;
}

/** Resolve one unexpired callback state without creating state or scanning credential JSON. */
export async function readMcpOAuthPendingAuthorization(
  state: string,
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<string | undefined> {
  const result = await readExisting(context, { type: "mcpOAuth.pending", input: state });
  return result?.value;
}

/** Apply a bounded mutation under its original live store lease. */
export function mutateMcpOAuthStore(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  mutation: McpOAuthMutation,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<{ store: McpOAuthStore; applied: boolean }> {
  // Capture caller-owned values before worker opening can yield.
  const captured = structuredClone(mutation);
  return runMcpOAuthCredentialWrite(
    { storeKey, lease, context },
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.mutate", input: { storeKey, identity, mutation: captured } },
        { signal: lease.signal },
      ),
    authority,
  );
}

/** Claim one exact unexpired callback state while its store lease is still owned. */
export function consumeOAuthState(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  state: string,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<boolean> {
  return runWithEonStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.consumePending", input: { storeKey, identity, state } },
        { signal: lease.signal },
      ),
    authority,
  );
}

/** Replace one store's callback state after OAuth persisted its session. */
export function writeMcpOAuthPendingAuthorization(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  state: string,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<void> {
  return runWithEonStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.writePending", input: { storeKey, identity, state } },
        { signal: lease.signal },
      ),
    authority,
  );
}

/** Delete callback correlation for one settled or cleared OAuth store. */
export function deleteMcpOAuthPendingAuthorization(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<void> {
  return runWithEonStateLeaseWorker(
    lease,
    context,
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.deletePending", input: { storeKey, identity } },
        { signal: lease.signal },
      ),
    authority,
  );
}

/** Clear one OAuth session while retaining explicit logout provenance. */
export function clearMcpOAuthStore(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<void> {
  return runMcpOAuthCredentialWrite(
    { storeKey, lease, context },
    (scope, identity) =>
      scope.execute(
        { type: "mcpOAuth.clear", input: { storeKey, identity } },
        { signal: lease.signal },
      ),
    authority,
  );
}

/** The lease owns admission; the credential owner fences and publishes its authorization fact. */
async function runMcpOAuthCredentialWrite<T>(
  { storeKey, lease, context }: McpOAuthStoreWriteOptions,
  operation: (
    scope: Pick<SqliteWorkerStore<EonStateWorkerOperations>, "execute">,
    identity: EonStateLeaseIdentity,
  ) => Promise<T>,
  authority?: EonStateLeaseWorkerAuthority,
): Promise<T> {
  let owner: ReturnType<typeof retainMcpOAuthAuthorizationState> | undefined;
  let settle: ReturnType<ReturnType<typeof retainMcpOAuthAuthorizationState>["fence"]> | undefined;
  let publicationSettled: Promise<void> | undefined;
  const beforeCommit = authority?.beforeCommit;
  try {
    return await withEonStateLeaseWorkerAdmission(
      lease,
      context.admission.databasePath,
      (leaseScope) =>
        runEonStateWorkerOperation(context, (scope) => operation(scope, leaseScope.identity), {
          assertCurrent: leaseScope.assertCurrent,
          createAdmission(retained) {
            const binding = leaseScope.createAdmission(retained);
            publicationSettled = retained.settled.then((outcome) => {
              if (!settle) {
                return;
              }
              let known = false;
              try {
                const receipt = binding.admission.committed?.facts;
                if (
                  receipt !== undefined &&
                  (!isMcpOAuthAuthorizationReceipt(receipt) || receipt.storeKey !== storeKey)
                ) {
                  throw new Error("MCP OAuth mutation returned an invalid commit receipt");
                }
                known = outcome.kind !== "unknown";
                settle(known, receipt?.authorization);
              } finally {
                settle(known);
              }
            });
            void publicationSettled.catch(() => undefined);
            return binding;
          },
        }),
      {
        ...authority,
        assertCurrent: authority?.assertCurrent ?? (() => {}),
        beforeCommit() {
          beforeCommit?.();
          owner = retainMcpOAuthAuthorizationState(context.admission, storeKey);
          settle = owner.fence();
        },
      },
    );
  } finally {
    try {
      // Result delivery or caller revocation cannot reopen a still-pending native commit.
      await publicationSettled;
    } finally {
      owner?.release();
    }
  }
}

/** Remove orphan callback rows for a removed server's requester prefix. */
export function deleteMcpOAuthPendingAuthorizationsByPrefix(
  prefix: string,
  context: EonStateWorkerContext = captureEonStateWorkerContext(),
): Promise<void> {
  return runEonStateWorkerOperation(
    context,
    (scope) => scope.execute({ type: "mcpOAuth.clearPendingPrefix", input: prefix }),
    {
      assertCurrent: context.admission.assertCurrent,
      createAdmission: createSqliteWorkerWriteAdmission(context.admission.assertCurrent, [
        context.admission.databasePath,
      ]),
    },
  );
}
