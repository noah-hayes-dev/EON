import fs from "node:fs";
import nodePath from "node:path";
import { expect, vi } from "vitest";
import type { EonConfig } from "../config/types.eon.js";
import { requireNodeSqlite } from "../infra/node-sqlite.js";
import * as snapshots from "../infra/sqlite-snapshot-source.js";
import { OPENCLAW_AGENT_SCHEMA_VERSION as agent } from "./eon-agent-db-contract.js";
import * as agentDb from "./eon-agent-db.js";
import { resolveEonAgentSqlitePath } from "./eon-agent-db.paths.js";
import {
  assertEonDatabasesReady as assertReady,
  preflightEonDatabaseSchemas as inspectSchemas,
} from "./eon-database-preflight.js";
import { OPENCLAW_STATE_SCHEMA_VERSION as state } from "./eon-state-db-contract.js";
import * as stateDb from "./eon-state-db.js";
import { resolveEonStateSqlitePath } from "./eon-state-db.paths.js";

type ReadinessOptions = Parameters<typeof assertReady>[0];
type InspectionOptions = Parameters<typeof inspectSchemas>;

export function databaseFixture(dir: string, extraEnv?: NodeJS.ProcessEnv) {
  const env = { ...extraEnv, OPENCLAW_STATE_DIR: dir };
  return {
    dir,
    env,
    statePath: resolveEonStateSqlitePath(env),
    agentPath: (agentId = "main") => resolveEonAgentSqlitePath({ agentId, env }),
    state: () => stateDb.openEonStateDatabase({ env }),
    agent: (agentId = "main", pathname?: string) =>
      agentDb.openEonAgentDatabase({ agentId, path: pathname, env }),
    close: closeDatabases,
    doctor: (targets: readonly { agentId: string; path: string }[] = [], config?: EonConfig) =>
      assertReady({ env, config, operation: "doctor", configuredAgentDatabaseTargets: targets }),
    ready: (
      config?: EonConfig,
      operation: "gateway-startup" | "gateway-restart" = "gateway-startup",
      callbacks: Pick<ReadinessOptions, "onAgentInspection" | "onRegisteredAgentDatabases"> = {},
    ) =>
      operation === "gateway-startup"
        ? assertReady({ env, config: config ?? {}, operation, ...callbacks })
        : assertReady({ env, config, operation, ...callbacks }),
    inspect: (options: Omit<InspectionOptions[0], "env"> = {}, purpose?: InspectionOptions[1]) =>
      inspectSchemas({ env, ...options }, purpose),
  };
}

export const supportedVersions = { state, agent };
export const compatible = { incompatible: [], indeterminate: [] };

export const versionRow = (
  kind: "state" | "agent",
  path: string,
  foundVersion: number,
  supportedVersion?: number,
) => ({
  kind,
  path,
  foundVersion,
  ...(supportedVersion === undefined ? {} : { supportedVersion }),
});

export function failureRow(kind: "state" | "agent", path: string, reason: unknown) {
  return { kind, path, reason };
}

export const agentConfig = (ids: string[], systemAgent: string): EonConfig => ({
  agents: {
    entries: Object.fromEntries(ids.map((id) => [id, {}])),
    defaults: { systemAgent: { agentId: systemAgent } },
  },
});

export const expectFiles = (paths: string[], exists: boolean) =>
  expect(paths.map((pathname) => fs.existsSync(pathname))).toEqual(paths.map(() => exists));

export function closeDatabases() {
  agentDb.closeEonAgentDatabasesForTest();
  stateDb.closeEonStateDatabaseForTest();
}

export const openRawDatabase = (pathname: string, options: { readOnly?: boolean } = {}) =>
  new (requireNodeSqlite().DatabaseSync)(pathname, options);

export function execSql(pathname: string, sql: string) {
  using database = openRawDatabase(pathname);
  database.exec(sql);
}

export function rejectSnapshot(pathname: string, message: string, normalize = false) {
  const prepare = snapshots.prepareSqliteReadOnlyLocation;
  return vi
    .spyOn(snapshots, "prepareSqliteReadOnlyLocation")
    .mockImplementation((source, options) => {
      if ((normalize ? nodePath.resolve(source) : source) === pathname) {
        throw new Error(message);
      }
      return prepare(source, options);
    });
}
