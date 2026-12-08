import type { SandboxRegistryCleanupOperations } from "../agents/sandbox/registry.kernel.js";
import type { reserveWorktreeCapacityInWorker } from "../agents/worktrees/capacity.worker.js";
import type { recoverPendingWorktreesInWorker } from "../agents/worktrees/registry-run-end.worker.js";
import type { WorktreeTemplateWorkerOperations } from "../agents/worktrees/template-registry.worker.js";
import type { CronStateWorkerOperations } from "../cron/store/worker-contract.js";
import type { RestartLifecycleWorkerOperations } from "../infra/restart-lifecycle.worker.js";
import type {
  SqliteWalPeriodicRequest,
  SqliteWalPeriodicResult,
} from "../infra/sqlite-wal-write-admission.js";
import type { SqliteWorkerPreparedBackend } from "../infra/sqlite-worker-contract.js";
import type { SqliteWorkerAdmissionFactory } from "../infra/sqlite-worker-operation-admission.js";
import type { UpdateRunWorkerOperations } from "../infra/update-run-mutation.types.js";
import type { PluginStateWriteOperations } from "../plugin-state/plugin-state-worker-contract.js";
import type { CaptureWorkerOperations } from "../proxy-capture/store.worker-contract.js";
import type { SkillUploadWorkerOperations } from "../skills/lifecycle/upload-store.worker-contract.js";
import type { TemplateAddStateWorkerOperations } from "../templates/add-state-worker-contract.js";
import type { GitHubPublicationSourceOperations } from "./github-publication-source-contract.js";
import type { releaseExitedEonAgentDatabaseLeaseInDatabase } from "./eon-agent-db-lease-rows.js";
import type { EonAgentDatabaseWorkerLeaseReceipt } from "./eon-agent-db-lease.js";
import type { EonStateLeaseLifecycleOperations } from "./eon-state-lease-context.js";
import type { StateSchemaPublicationBlocker } from "./eon-state-schema-publication.js";
import type { RegisteredStateWorkerOperations } from "./eon-state-worker-registry.js";

/** Commands share one physical shared-state actor; bindings belong to commands, not open input. */
export type EonStateWorkerOperations = Omit<
  RegisteredStateWorkerOperations,
  keyof SandboxRegistryCleanupOperations
> &
  GitHubPublicationSourceOperations &
  RestartLifecycleWorkerOperations &
  WorktreeTemplateWorkerOperations &
  TemplateAddStateWorkerOperations &
  UpdateRunWorkerOperations &
  CaptureWorkerOperations &
  PluginStateWriteOperations &
  CronStateWorkerOperations &
  EonStateLeaseLifecycleOperations & {
    "worktrees.reserveCapacity": {
      input: Parameters<typeof reserveWorktreeCapacityInWorker>[0];
      output: ReturnType<typeof reserveWorktreeCapacityInWorker>;
    };
    "worktrees.recoverPending": {
      input: Parameters<typeof recoverPendingWorktreesInWorker>[0];
      output: ReturnType<typeof recoverPendingWorktreesInWorker>;
    };
    "database.walMaintenance": { input: SqliteWalPeriodicRequest; output: SqliteWalPeriodicResult };
    "database.publishSchema": {
      input: undefined;
      output: StateSchemaPublicationBlocker | undefined;
    };
  };

/** Retiring owners dispatch only exact, physically bound cleanup receipts. */
export type EonStateWorkerCleanupOperations = Pick<
  EonStateLeaseLifecycleOperations,
  "stateLease.release"
> &
  Pick<SkillUploadWorkerOperations, "skillUploads.release"> &
  SandboxRegistryCleanupOperations & {
    "agentDatabases.releaseExitedLease": {
      input: EonAgentDatabaseWorkerLeaseReceipt & {
        outcome: Parameters<typeof releaseExitedEonAgentDatabaseLeaseInDatabase>[2];
      };
      output: void;
    };
  };

export type EonStateWorkerBackend = SqliteWorkerPreparedBackend<
  EonStateWorkerOperations & EonStateWorkerCleanupOperations
>;

/** Host-only admission options; never serialized with a worker command. */
export type EonStateWorkerOperationOptions = {
  existingOnly?: boolean;
  signal?: AbortSignal;
  assertCurrent?: (commandType?: PropertyKey) => void;
  createAdmission?: SqliteWorkerAdmissionFactory;
};
