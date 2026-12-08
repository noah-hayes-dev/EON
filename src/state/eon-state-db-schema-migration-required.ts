import { StartupMaintenanceRequiredError } from "../infra/startup-maintenance-required.js";

export const LEGACY_SKILL_WORKSHOP_COLLECTION_REVIEWS_INDEX =
  "idx_skill_workshop_collection_reviews_workspace_time";

type EonStateDatabaseSchemaMigrationRequiredKind =
  | "audit-events-v2"
  | "legacy-cron-run-logs"
  | "legacy-workshop-review-index";

export class EonStateDatabaseSchemaMigrationRequiredError extends StartupMaintenanceRequiredError {
  constructor(
    override readonly kind: EonStateDatabaseSchemaMigrationRequiredKind,
    readonly pathname: string,
  ) {
    super(
      kind,
      `EON state database schema migration required (${kind}) at ${pathname}; run eon doctor --fix to migrate it.`,
    );
    this.name = "EonStateDatabaseSchemaMigrationRequiredError";
  }
}

/** Runtime readers report malformed legacy state without entering repair mode. */
export function normalizeEonStateSchemaReadError(error: unknown, pathname: string): unknown {
  if (
    error instanceof Error &&
    error.message.startsWith(
      `malformed database schema (${LEGACY_SKILL_WORKSHOP_COLLECTION_REVIEWS_INDEX})`,
    )
  ) {
    const required = new EonStateDatabaseSchemaMigrationRequiredError(
      "legacy-workshop-review-index",
      pathname,
    );
    required.cause = error;
    return required;
  }
  return error;
}

// Preserve typed refusals and cancellation reasons while adding missing startup context.
export function annotateStartupStateInspectionFailure(
  failure: unknown,
  pathname: string,
  signal?: AbortSignal,
): unknown {
  if (!signal?.aborted && failure instanceof Error && !failure.message.includes(pathname)) {
    failure.message = `EON state database ${pathname} failed startup inspection: ${failure.message}`;
  }
  return failure;
}
