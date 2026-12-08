import type { EonDatabaseMaintenanceScope } from "../state/eon-state-db-async-lifecycle.js";
import {
  joinEonStateDatabaseBorrowers,
  releaseEonStateDatabaseCustody,
} from "../state/eon-state-db-cache.js";
import type { GatewayLockRole } from "./gateway-lock-payload.js";
import type { GatewayOwnerLease } from "./gateway-owner-lease.js";

/** Keep physical custody until the final lease write and native consumers settle. */
export async function drainGatewayLockResources(
  lease: GatewayOwnerLease | undefined,
  maintenance: Pick<EonDatabaseMaintenanceScope, "close"> | undefined,
  role: GatewayLockRole,
): Promise<void> {
  await lease?.release();
  if (role === "gateway") {
    await joinEonStateDatabaseBorrowers();
  }
  await maintenance?.close();
  if (role === "gateway") {
    await releaseEonStateDatabaseCustody();
  }
}
