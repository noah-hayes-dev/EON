import {
  hydrateEonStateWorkerError,
  retainEonStateWorkerErrorPayload,
  type EonStateWorkerErrorPayload,
} from "../state/eon-state-worker-error.js";
import { SqliteSnapshotDirectoryBusyError } from "./sqlite-lifecycle-errors.js";

export function decodeSqliteSnapshotStagingError(
  payload: EonStateWorkerErrorPayload | undefined,
): Error {
  const remote = new Error("SQLite snapshot staging failed");
  // SAFETY: The bundled staging worker encodes this private native-resource failure.
  retainEonStateWorkerErrorPayload(remote, payload as EonStateWorkerErrorPayload);
  const error = hydrateEonStateWorkerError(remote, { includeOrdinary: true });
  return error.name === "SqliteSnapshotDirectoryBusyError"
    ? new SqliteSnapshotDirectoryBusyError(error.message, { cause: error.cause })
    : error;
}
