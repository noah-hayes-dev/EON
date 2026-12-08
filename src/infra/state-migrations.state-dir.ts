import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  probePathCaseInsensitiveSync,
  resolvePathPrefixSync,
  retainEntryForPublication,
} from "@openclaw/fs-safe/advanced";
import { isPathInside } from "@openclaw/fs-safe/path";
import { resolveProfileStateDir } from "../cli/profile-utils.js";
import { inspectLegacyOAuthSidecarsBeforeConfigRecovery } from "../commands/doctor-auth-legacy-paths.js";
import type { EonConfigWithLegacyRoster } from "../config/legacy.roster.js";
import { formatFleetFindings, inspectEonOwnerFile } from "../config/eon-owner.js";
import { resolveLegacyStateDirs, resolveNewStateDir, resolveStateDir } from "../config/paths.js";
import { inspectPersistedInstalledPluginIndexInstallRecordsSync } from "../plugins/installed-plugin-index-record-state.js";
import { clearPluginMetadataLifecycleCaches } from "../plugins/plugin-metadata-lifecycle.js";
import { withArtifactPreservingStateReads } from "../state/eon-state-db-readonly.js";
import { resolveRequiredOsHomeDir, resolveUserPath } from "./home-dir.js";
import { resolveIdentityPathViaExistingAncestorSync } from "./path-existence.js";
import { resolveLegacyProfileMigrationExceptions } from "./state-migrations.profile-scope.js";

let autoMigrateStateDirChecked = false;

type StateDirMigrationResult = {
  migrated: boolean;
  skipped: boolean;
  changes: string[];
  warnings: string[];
  notices?: string[];
};

function lstatIfPresent(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

function resolveProfileWorkspaceIdentity(workspace: string): string {
  try {
    // Config can own a workspace before it exists, including through dangling aliases.
    const resolved = resolvePathPrefixSync(workspace);
    const canonicalPath = path.join(resolved.existingPath, ...resolved.unresolvedSegments);
    if (
      resolved.unresolvedSegments.length > 0 &&
      probePathCaseInsensitiveSync(canonicalPath, { allowTemporaryProbe: false }) === true
    ) {
      return path.join(
        resolved.existingPath,
        ...resolved.unresolvedSegments.map((segment) =>
          segment.replace(/[A-Z]/g, (character) => character.toLowerCase()),
        ),
      );
    }
    return canonicalPath;
  } catch {
    return resolveIdentityPathViaExistingAncestorSync(workspace);
  }
}

function resolveConfiguredProfileWorkspace(params: {
  config?: EonConfigWithLegacyRoster;
  source: string;
  target: string;
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): string | undefined {
  const agents = params.config?.agents;
  const workspaces = [
    agents?.defaults?.workspace,
    ...Object.values(agents?.entries ?? {}).map((entry) => entry.workspace),
    ...(agents?.list ?? []).map((entry) => entry.workspace),
  ].flatMap((workspace) =>
    workspace?.trim()
      ? [resolveProfileWorkspaceIdentity(resolveUserPath(workspace, params.env, params.homedir))]
      : [],
  );
  if (workspaces.length === 0) {
    return undefined;
  }
  return [params.source, params.target].find((workspace) =>
    workspaces.includes(resolveProfileWorkspaceIdentity(workspace)),
  );
}

export function resolveLegacyProfileWorkspaceMigrationPaths(params: {
  config?: EonConfigWithLegacyRoster;
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): { source: string; target: string } | undefined {
  const env = params.env ?? process.env;
  const homedir = params.homedir ?? os.homedir;
  const { profileWorkspace: source } = resolveLegacyProfileMigrationExceptions({ env, homedir });
  if (!source) {
    return undefined;
  }
  const paths = {
    source,
    target: path.join(
      resolveProfileStateDir(env.OPENCLAW_PROFILE ?? "default", env, homedir),
      "workspace",
    ),
  };
  return resolveConfiguredProfileWorkspace({ ...params, ...paths }) ? undefined : paths;
}

export function resolvePendingLegacyProfileWorkspaceMigrationPaths(params: {
  config?: EonConfigWithLegacyRoster;
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): { source: string; target: string } | undefined {
  const paths = resolveLegacyProfileWorkspaceMigrationPaths(params);
  // An occupied target remains pending owner work: execution refuses it, so the
  // read-only plan must retain both endpoints instead of silently omitting it.
  return paths && lstatIfPresent(paths.source) ? paths : undefined;
}

export function migrateLegacyProfileWorkspace(params: {
  config?: EonConfigWithLegacyRoster;
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): { changes: string[]; warnings: string[]; notices?: string[] } {
  const paths = resolveLegacyProfileWorkspaceMigrationPaths({
    env: params.env,
    homedir: params.homedir,
  });
  if (!paths) {
    return { changes: [], warnings: [] };
  }

  try {
    const legacyDir = paths.source;
    const targetDir = paths.target;
    const legacyStat = lstatIfPresent(legacyDir);
    if (!legacyStat) {
      return { changes: [], warnings: [] };
    }
    const configured = resolveConfiguredProfileWorkspace({ ...params, ...paths });
    if (configured) {
      const other = configured === legacyDir ? targetDir : legacyDir;
      return {
        changes: [],
        warnings: [],
        ...(lstatIfPresent(other)
          ? {
              notices: [
                `Profile workspace: keeping configured workspace at ${configured}; existing workspace at ${other} was left unchanged.`,
              ],
            }
          : {}),
      };
    }
    if (!legacyStat.isDirectory() && !legacyStat.isSymbolicLink()) {
      return {
        changes: [],
        warnings: [
          `Profile workspace migration skipped: legacy path is not a directory (${legacyDir}).`,
        ],
      };
    }
    if (lstatIfPresent(targetDir)) {
      return {
        changes: [],
        warnings: [
          `Profile workspace migration skipped: target already exists (${targetDir}). Kept legacy workspace at ${legacyDir}; merge manually.`,
        ],
      };
    }
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.renameSync(legacyDir, targetDir);
    return { changes: [`Profile workspace: ${legacyDir} → ${targetDir}`], warnings: [] };
  } catch (error) {
    return {
      changes: [],
      warnings: [`Profile workspace migration failed: ${String(error)}`],
    };
  }
}

/** Default relocation names remain useful for locating retained pre-migration evidence. */
export function resolveLegacyStateDirMigrationCandidates(params: {
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): Array<{ source: string; target: string }> {
  const env = params.env ?? process.env;
  if (
    env.EON_STATE_DIR?.trim() ||
    env.OPENCLAW_STATE_DIR?.trim() ||
    env.OPENCLAW_HOME?.trim() ||
    env.OPENCLAW_CONFIG_PATH?.trim()
  ) {
    return [];
  }
  const home = resolveRequiredOsHomeDir(env, params.homedir ?? os.homedir);
  const homedir = () => home;
  const target = resolveNewStateDir(homedir);
  return resolveLegacyStateDirs(homedir).map((source) => ({ source, target }));
}

export function resolvePendingLegacyStateDirMigrationPaths(params: {
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}): { source: string; target: string } | undefined {
  return resolveLegacyStateDirMigrationCandidates(params).find(
    ({ source, target }) => lstatIfPresent(source) && !lstatIfPresent(target),
  );
}

export function resolveLegacyStateConfigPath(stateDir: string): string {
  const canonical = path.join(stateDir, "eon.json");
  return fs.existsSync(canonical) ? canonical : path.join(stateDir, "clawdbot.json");
}

function renameLegacyPath(source: string, target: string, kind: "directory" | "file") {
  try {
    const parentPath = fs.realpathSync(path.dirname(source));
    const parent = { path: parentPath, identity: fs.statSync(parentPath, { bigint: true }) };
    const publication = retainEntryForPublication({
      source: {
        parent,
        basename: path.basename(source),
        expected: { ...fs.lstatSync(source, { bigint: true }), kind },
      },
      destination: { parent, basename: path.basename(target) },
      assertBeforeMutation: () => {},
    });
    const result = publication.publish();
    if (
      result.transition !== "committed" ||
      result.verification !== "verified" ||
      result.resources !== "closed" ||
      result.issues.length > 0
    ) {
      throw new AggregateError(
        result.issues.map((issue) => issue.cause),
        "Legacy rename did not complete cleanly.",
      );
    }
  } catch (cause) {
    throw new Error(
      `Could not complete legacy rename ${source} → ${target}; stop EON and inspect both paths before retrying Doctor.`,
      { cause },
    );
  }
}

type StateDirMigrationParams = {
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
};

/**
 * Rename a pre-rename config file to the current name, keeping a verified copy first.
 *
 * The config file is the one small irreplaceable artifact in the state directory: channel wiring
 * and provider logins live in it. So the old file is copied to
 * `<stateDir>/pre-migration-<timestamp>/` and the copy is size-checked before the rename, and the
 * rename is refused if that copy cannot be written. An explicitly configured config path is never
 * touched, because it belongs to whoever set it.
 */
export function migrateLegacyConfigFileName(
  params: StateDirMigrationParams = {},
): StateDirMigrationResult {
  const env = params.env ?? process.env;
  const changes: string[] = [];
  const warnings: string[] = [];
  const result = (migrated = false): StateDirMigrationResult => ({
    migrated,
    skipped: !migrated,
    changes,
    warnings,
  });
  if (env.EON_CONFIG_PATH?.trim() || env.OPENCLAW_CONFIG_PATH?.trim()) {
    return result();
  }
  const stateDir = resolveStateDir(env, params.homedir ?? os.homedir);
  const target = path.join(stateDir, "eon.json");
  // A config that still describes a fleet says so once, in the warnings this pass already reports.
  // Fleet shapes only: every install that predates the owner block lacks one, and that is not news.
  const effectiveConfigFile = [
    target,
    path.join(stateDir, "openclaw.json"),
    path.join(stateDir, "clawdbot.json"),
  ].find((candidate) => fs.existsSync(candidate));
  if (effectiveConfigFile) {
    warnings.push(...formatFleetFindings(inspectEonOwnerFile(effectiveConfigFile)));
  }
  if (fs.existsSync(target)) {
    return result();
  }
  const source = ["openclaw.json", "clawdbot.json"]
    .map((name) => path.join(stateDir, name))
    .find((candidate) => fs.existsSync(candidate));
  if (!source) {
    return result();
  }
  const backupDir = path.join(
    stateDir,
    `pre-migration-${new Date().toISOString().replaceAll(":", "").slice(0, 13)}`,
  );
  const backupPath = path.join(backupDir, path.basename(source));
  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(source, backupPath);
    const sourceBytes = fs.statSync(source).size;
    const backupBytes = fs.statSync(backupPath).size;
    if (sourceBytes !== backupBytes) {
      throw new Error(`backup size ${backupBytes} does not match source ${sourceBytes}`);
    }
  } catch (error) {
    warnings.push(
      `Config file rename skipped: could not write a verified copy first (${String(error)}). ` +
        `Rename ${source} to ${target} manually once that path is writable.`,
    );
    return result();
  }
  try {
    fs.renameSync(source, target);
  } catch (error) {
    warnings.push(`Config file rename failed: ${String(error)}; the copy at ${backupPath} is intact.`);
    return result();
  }
  changes.push(`Config file: ${source} → ${target}`);
  changes.push(`Config copy kept: ${backupPath}`);
  return result(true);
}

/** Agent database filenames from before the rename, paired with the name in use now. */
const LEGACY_AGENT_DATABASE_FILE_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["openclaw-agent.sqlite", "eon-agent.sqlite"],
  ["incognito-openclaw-agent.sqlite", "incognito-eon-agent.sqlite"],
];

/**
 * Rename an agent database written under the previous name.
 *
 * The database is the agent's own state: its sessions, its memory rows, its journal. A rename that
 * loses it is worse than a config file that has to be re-entered, so each file is copied into a
 * pre-migration directory and the copy is size-checked before the original is moved. The current
 * name is never overwritten, and a file that fails either step is left exactly where it was.
 */
export function migrateLegacyAgentDatabaseFileNames(
  params: StateDirMigrationParams = {},
): StateDirMigrationResult {
  const env = params.env ?? process.env;
  const changes: string[] = [];
  const warnings: string[] = [];
  const result = (migrated = false): StateDirMigrationResult => ({
    migrated,
    skipped: !migrated,
    changes,
    warnings,
  });
  const stateDir = resolveStateDir(env, params.homedir ?? os.homedir);
  const agentsDir = path.join(stateDir, "agents");
  let agentDirs: string[];
  try {
    agentDirs = fs
      .readdirSync(agentsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => path.join(agentsDir, entry.name, "agent"));
  } catch {
    return result();
  }
  const backupDir = path.join(
    stateDir,
    `pre-migration-${new Date().toISOString().replaceAll(":", "").slice(0, 13)}`,
  );
  let migrated = false;
  for (const dir of agentDirs) {
    for (const [legacyName, currentName] of LEGACY_AGENT_DATABASE_FILE_NAMES) {
      const source = path.join(dir, legacyName);
      const target = path.join(dir, currentName);
      if (!fs.existsSync(source) || fs.existsSync(target)) {
        continue;
      }
      const backupPath = path.join(backupDir, path.relative(stateDir, source));
      try {
        fs.mkdirSync(path.dirname(backupPath), { recursive: true, mode: 0o700 });
        fs.copyFileSync(source, backupPath);
        const sourceBytes = fs.statSync(source).size;
        const backupBytes = fs.statSync(backupPath).size;
        if (sourceBytes !== backupBytes) {
          throw new Error(`backup size ${backupBytes} does not match source ${sourceBytes}`);
        }
      } catch (error) {
        warnings.push(
          `Agent database rename skipped: could not write a verified copy first (${String(error)}). ` +
            `Rename ${source} to ${target} manually once that path is writable.`,
        );
        continue;
      }
      try {
        fs.renameSync(source, target);
      } catch (error) {
        warnings.push(
          `Agent database rename failed: ${String(error)}; the copy at ${backupPath} is intact.`,
        );
        continue;
      }
      changes.push(`Agent database: ${source} → ${target}`);
      changes.push(`Agent database copy kept: ${backupPath}`);
      migrated = true;
      // The write-ahead log belongs to the database that just moved. A sidecar left behind is
      // inert; one moved without its database is not, so these follow the successful rename.
      for (const suffix of ["-wal", "-shm"]) {
        const sidecarSource = source + suffix;
        const sidecarTarget = target + suffix;
        if (!fs.existsSync(sidecarSource) || fs.existsSync(sidecarTarget)) {
          continue;
        }
        try {
          fs.renameSync(sidecarSource, sidecarTarget);
        } catch (error) {
          warnings.push(`Agent database sidecar left in place: ${String(error)}`);
        }
      }
    }
  }
  return result(migrated);
}

/** Reserve the once-only migration while its caller transfers maintenance custody. */
export function prepareLegacyStateDirMigration(params: StateDirMigrationParams) {
  if (autoMigrateStateDirChecked) {
    return undefined;
  }
  const result = migrateLegacyStateDirRoot(params);
  // The config file rename is independent of the directory migration: a directory that already
  // moved in an earlier run can still carry a pre-rename config file.
  const configRename = migrateLegacyConfigFileName(params);
  result.changes.push(...configRename.changes);
  result.warnings.push(...configRename.warnings);
  if (configRename.migrated) {
    result.migrated = true;
    result.skipped = false;
  }
  // The database rename runs in the same pass: a config that moved while the agent databases did
  // not would leave the agent on empty state with the old files still on disk.
  const databaseRename = migrateLegacyAgentDatabaseFileNames(params);
  result.changes.push(...databaseRename.changes);
  result.warnings.push(...databaseRename.warnings);
  if (databaseRename.migrated) {
    result.migrated = true;
    result.skipped = false;
  }
  autoMigrateStateDirChecked = true;
  return {
    stateDir: resolveStateDir(params.env ?? process.env, params.homedir ?? os.homedir),
    result,
  };
}

export async function autoMigrateLegacyStateDir(
  params: StateDirMigrationParams,
): Promise<StateDirMigrationResult> {
  const prepared = prepareLegacyStateDirMigration(params);
  return prepared ? prepared.result : { migrated: false, skipped: true, changes: [], warnings: [] };
}

function migrateLegacyStateDirRoot(params: StateDirMigrationParams): StateDirMigrationResult {
  const env = params.env ?? process.env;
  const paths = resolveLegacyStateDirMigrationCandidates(params).find(({ source }) =>
    lstatIfPresent(source),
  );
  const changes: string[] = [];
  const warnings: string[] = [];
  const result = () => ({ migrated: changes.length > 0, skipped: !paths, changes, warnings });
  if (!paths) {
    return result();
  }
  const { source, target } = paths;
  if (lstatIfPresent(target)) {
    warnings.push(
      `Both ${source} and ${target} exist; leave them unchanged and move the legacy data manually before rerunning Doctor.`,
    );
    return result();
  }
  if (!lstatIfPresent(source)?.isDirectory()) {
    warnings.push(
      `Legacy state path is not a directory: ${source}; move it manually before rerunning Doctor.`,
    );
    return result();
  }
  const configPath = resolveLegacyStateConfigPath(source);
  const sidecarPaths = inspectLegacyOAuthSidecarsBeforeConfigRecovery({
    env,
    configPath,
    stateDir: source,
  });
  const pluginInstallWarning = withArtifactPreservingStateReads(() =>
    inspectPersistedInstalledPluginIndexInstallRecordsSync({ stateDir: source }).status ===
    "invalid"
      ? `State dir migration skipped because persisted plugin install records in ${source} are invalid`
      : null,
  );
  if (pluginInstallWarning) {
    warnings.push(pluginInstallWarning);
    return result();
  }
  // Copy the config file beside the target before the directory moves, and verify the copy by
  // size. A rename is atomic and reversible, but the config is the one small irreplaceable file
  // (channel wiring, provider logins), so it gets a copy that survives the move.
  const backupDir = path.join(
    path.dirname(target),
    `${path.basename(target)}-pre-migration-${new Date().toISOString().replaceAll(":", "").slice(0, 13)}`,
  );
  const backupPath = path.join(backupDir, path.basename(configPath));
  if (!fs.existsSync(configPath)) {
    // A legacy state dir with no config file is legitimate (nothing configured yet); there is
    // nothing to back up, and refusing to migrate would strand the rest of the data.
    changes.push(`Config backup: no config file in ${source}; nothing to copy`);
  } else {
    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      fs.copyFileSync(configPath, backupPath);
      const sourceBytes = fs.statSync(configPath).size;
      const backupBytes = fs.statSync(backupPath).size;
      if (sourceBytes !== backupBytes) {
        throw new Error(`backup size ${backupBytes} does not match source ${sourceBytes}`);
      }
      changes.push(`Config backup: ${configPath} → ${backupPath}`);
    } catch (error) {
      warnings.push(
        `State dir migration skipped: could not write a config backup first (${String(error)}). ` +
          `Move ${source} to ${target} manually, or rerun Doctor once the backup path is writable.`,
      );
      return result();
    }
  }
  renameLegacyPath(source, target, "directory");
  clearPluginMetadataLifecycleCaches();
  changes.push(`State dir: ${source} → ${target}`);
  // Configured absolute/tilde locators are not rewritten by the directory owner.
  // Keep their preserved credential bytes recoverable without restoring a legacy alias.
  const movedOAuthDirs = new Set(
    sidecarPaths
      .filter((file) => isPathInside(source, file))
      .map((file) => path.dirname(path.dirname(file))),
  );
  for (const oauthDir of movedOAuthDirs) {
    const movedOAuthDir = path.join(target, path.relative(source, oauthDir));
    const quotedOAuthDir = `'${movedOAuthDir.replaceAll("'", "'\\''")}'`;
    warnings.push(
      `OAuth sidecars were preserved at ${movedOAuthDir} (previously ${oauthDir}). If an OAuth directory still points at the old location, update the configured OPENCLAW_OAUTH_DIR and run OPENCLAW_OAUTH_DIR=${quotedOAuthDir} openclaw doctor --fix to recover those credentials.`,
    );
  }
  return result();
}

/** Read-only: whether {@link renameLegacyConfigFile} would rename `clawdbot.json`. */
export function hasPendingLegacyConfigFileRename(stateDir: string): boolean {
  return (
    Boolean(lstatIfPresent(path.join(stateDir, "clawdbot.json"))) &&
    !lstatIfPresent(path.join(stateDir, "eon.json")) &&
    !lstatIfPresent(path.join(path.dirname(stateDir), ".clawdbot"))
  );
}

export function renameLegacyConfigFile(stateDir: string): string[] {
  const source = path.join(stateDir, "clawdbot.json");
  const target = path.join(stateDir, "eon.json");
  if (!hasPendingLegacyConfigFileRename(stateDir)) {
    return [];
  }
  renameLegacyPath(source, target, "file");
  return [`Config: ${source} → ${target}`];
}
