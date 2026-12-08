import { afterEach, expect, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../test/helpers/temp-dir.js";
import { isSessionStoreTopologyChange, sessionChanges } from "../sessions/session-row-changes.js";
import type { EonAgentDatabaseRegistrationCommit } from "./eon-agent-db-contract.js";
import * as registryListing from "./eon-agent-db-registry-listing.js";
import {
  closeEonAgentDatabasesAsync,
  closeEonAgentDatabasesForTest,
  resolveEonAgentSqlitePath,
} from "./eon-agent-db.js";
import {
  captureEonStateDatabaseReadAdmission,
  closeEonStateDatabaseAsync,
} from "./eon-state-db-cache.js";
import {
  closeEonStateDatabaseForTest,
  openEonStateDatabase,
} from "./eon-state-db.js";

export function useRegistrationFixture(beforeCleanup = () => {}) {
  const subscriptions = new Set<() => void>();
  const tempDirs = useAutoCleanupTempDirTracker((cleanup) =>
    afterEach(async () => {
      beforeCleanup();
      for (const stop of subscriptions) {
        stop();
      }
      subscriptions.clear();
      vi.restoreAllMocks();
      await closeEonAgentDatabasesAsync();
      await closeEonStateDatabaseAsync();
      closeEonAgentDatabasesForTest();
      closeEonStateDatabaseForTest();
      cleanup();
    }),
  );
  function createFixture(
    env = { OPENCLAW_STATE_DIR: tempDirs.make("openclaw-registration-commit-") },
  ) {
    const shared = openEonStateDatabase({ env });
    const options = { agentId: "registration-commit", env };
    const target = { ...options, path: resolveEonAgentSqlitePath(options) };
    const admission = captureEonStateDatabaseReadAdmission(shared.path);
    const receipt: EonAgentDatabaseRegistrationCommit = {
      agentId: target.agentId,
      agentPath: target.path,
      stateDatabasePath: shared.path,
      stateDatabaseIdentity: admission.identity.key,
    };
    const registrations = () => registryListing.readRegisteredAgentDatabases({ env }, false);
    const capture = (
      overrides: Partial<
        Parameters<typeof registryListing.captureEonAgentDatabaseRegistration>[0]
      > = {},
    ) =>
      registryListing.captureEonAgentDatabaseRegistration({
        agentId: target.agentId,
        agentPath: target.path,
        admission,
        ...overrides,
      });
    const entries = [expect.objectContaining({ agentId: target.agentId, path: target.path })];
    return { env, shared, target, admission, receipt, registrations, capture, entries };
  }
  function observeStores(database: ReturnType<typeof openEonStateDatabase>) {
    const trace: Array<{ kind: "commit" | "stores"; inTransaction: boolean }> = [];
    const facts: boolean[] = [];
    subscriptions.add(
      sessionChanges.subscribeFacts((change) => {
        if (isSessionStoreTopologyChange(change)) {
          facts.push(registryListing.isEonAgentDatabaseRegistryChange(change));
        }
      }),
    );
    const stop = sessionChanges.subscribe((change) => {
      if (isSessionStoreTopologyChange(change)) {
        trace.push({ kind: "stores", inTransaction: database.db.isTransaction });
      }
    });
    subscriptions.add(stop);
    return { trace, stop, facts };
  }
  return { createFixture, observeStores };
}
