import type { OAuthClientProvider } from "@modelcontextprotocol/client";
import { executeSqliteQuerySync, getNodeSqliteKysely } from "../infra/kysely-sync.js";
import { ensureMcpOAuthPendingSchema } from "../state/eon-state-db-schema-additive.js";
import {
  openEonStateDatabase,
  runEonStateWriteTransaction,
} from "../state/eon-state-db.js";
import {
  withEonStateLeaseAsync,
  type EonStateAsyncLeaseContext,
} from "../state/eon-state-lease.js";
import { captureEonStateWorkerContext } from "../state/eon-state-worker-context.js";
import type { EonStateWorkerContext } from "../state/eon-state-worker-context.types.js";
import type { McpOAuthIdentity } from "./mcp-oauth-identity.js";
import { createMcpOAuthClientProvider } from "./mcp-oauth-provider.js";
import type { McpOAuthStore } from "./mcp-oauth-store.js";
import { replaceMcpOAuthStoreInDatabase, type McpOAuthDatabase } from "./mcp-oauth-store.kernel.js";

/** Complete synthetic fixture records; never used while a test producer is running. */
export function seedMcpOAuthStoreForTest(
  storeKey: string,
  store: McpOAuthStore,
  pendingState?: string,
): void {
  const database = openEonStateDatabase();
  if (pendingState !== undefined) {
    ensureMcpOAuthPendingSchema(database.db);
  }
  runEonStateWriteTransaction(
    ({ db }) => {
      replaceMcpOAuthStoreInDatabase(db, storeKey, store);
      if (pendingState !== undefined) {
        const kysely = getNodeSqliteKysely<McpOAuthDatabase>(db);
        executeSqliteQuerySync(
          db,
          kysely.deleteFrom("mcp_oauth_pending_authorizations").where("store_key", "=", storeKey),
        );
        executeSqliteQuerySync(
          db,
          kysely
            .insertInto("mcp_oauth_pending_authorizations")
            .values({ state: pendingState, store_key: storeKey, create_time: Date.now() }),
        );
      }
    },
    { database },
  );
}

export function withMcpOAuthTestLease<T>(
  storeKey: string,
  run: (lease: EonStateAsyncLeaseContext, context: EonStateWorkerContext) => Promise<T>,
): Promise<T> {
  const context = captureEonStateWorkerContext();
  return withEonStateLeaseAsync(
    { scope: "core:mcp-oauth", key: storeKey, leaseMs: 60_000, waitMs: 30_000 },
    context,
    (lease) => run(lease, context),
  );
}

/** A provider never escapes the callback that retains its real store lease. */
export function withMcpOAuthProviderForTest<T>(
  params: Omit<Parameters<typeof createMcpOAuthClientProvider>[0], "lease" | "storeContext">,
  run: (provider: OAuthClientProvider) => Promise<T>,
): Promise<T> {
  return withMcpOAuthTestLease(params.identity.storeKey, async (lease, storeContext) => {
    const provider = await createMcpOAuthClientProvider({ ...params, lease, storeContext });
    return await run(provider);
  });
}

export async function saveMcpOAuthAccessTokenForTest(
  identity: McpOAuthIdentity,
  accessToken: string,
  expiresIn = 3600,
): Promise<void> {
  await withMcpOAuthProviderForTest({ identity }, async (provider) => {
    await provider.saveTokens({
      access_token: accessToken,
      refresh_token: "test-auth-token",
      token_type: "Bearer",
      expires_in: expiresIn,
    });
  });
}

export function resolvedOAuthConfig(identity: McpOAuthIdentity) {
  return {
    kind: "http" as const,
    transportType: "streamable-http" as const,
    url: identity.serverUrl,
    auth: "oauth" as const,
    description: identity.serverUrl,
    connectionTimeoutMs: 30_000,
    requestTimeoutMs: 60_000,
    supportsParallelToolCalls: false,
  };
}
