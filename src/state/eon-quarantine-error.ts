import { resolveGlobalSingleton } from "../shared/global-singleton.js";

export type EonDatabaseKind = "agent" | "state";
export type EonDatabaseQuarantine = {
  kind: EonDatabaseKind;
  quarantinedAt: number;
  reason: string;
};

export const DATABASE_QUARANTINE_READ_CLEANUP_ERROR_NAME = "EonQuarantineReadCleanupError";

// Source and compiled worker modules must recognize the same cleanup error identity.
export const EonQuarantineReadCleanupError = resolveGlobalSingleton(
  Symbol.for("openclaw.quarantineReadCleanupError"),
  () =>
    class QuarantineReadCleanupError extends AggregateError {
      constructor(
        errors: unknown[],
        readonly quarantine?: EonDatabaseQuarantine,
      ) {
        super(errors, "EON quarantine reader cleanup failed.", { cause: errors[0] });
        this.name = DATABASE_QUARANTINE_READ_CLEANUP_ERROR_NAME;
      }
    },
);
export type EonQuarantineReadCleanupError = InstanceType<
  typeof EonQuarantineReadCleanupError
>;
