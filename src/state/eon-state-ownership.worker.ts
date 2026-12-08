import { routeLogsToStderr } from "../logging/console.js";
import type { EonStateOwnershipWorkerReply } from "./eon-state-ownership-worker.js";
import {
  inspectEonStateOwnershipInProcess,
  type EonExternalStateOwnership,
} from "./eon-state-ownership.js";
import { encodeEonStateWorkerError } from "./eon-state-worker-error.js";

function inspect(databasePath: string | undefined): EonStateOwnershipWorkerReply {
  try {
    if (!databasePath) {
      throw new Error("Shared-state ownership worker requires a database path");
    }
    const ownership: EonExternalStateOwnership | null =
      inspectEonStateOwnershipInProcess(databasePath);
    return { ok: true, ownershipJson: JSON.stringify(ownership) };
  } catch (error) {
    const workerError = encodeEonStateWorkerError(error, { includeOrdinary: true });
    if (!workerError) {
      throw error;
    }
    return { ok: false, workerError };
  }
}

// Stdout carries only the JSON reply; raised console levels must not prefix it.
routeLogsToStderr();
process.stdout.write(JSON.stringify(inspect(process.argv[2])));
