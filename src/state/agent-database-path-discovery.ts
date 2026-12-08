import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { hasErrnoCode } from "../infra/errno.js";

/** The database file name in this agent directory, preferring the current name over the old one. */
function resolveAgentDatabaseFileNameSync(dir: string): string {
  try {
    if (!fsSync.existsSync(path.join(dir, "eon-agent.sqlite")) && fsSync.existsSync(path.join(dir, "openclaw-agent.sqlite"))) {
      return "openclaw-agent.sqlite";
    }
  } catch {
    // Fall through to the current name; the consumer validates database identity anyway.
  }
  return "eon-agent.sqlite";
}

/** Keep directory spellings until the consuming owner validates database identity. */
export async function listDefaultAgentDatabasePaths(
  stateDir: string,
): Promise<Array<{ agentId: string; path: string }>> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(path.join(stateDir, "agents"), { withFileTypes: true });
  } catch (error) {
    if (hasErrnoCode(error, "ENOENT")) {
      return [];
    }
    throw error;
  }
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => ({
      agentId: entry.name,
      path: path.resolve(
        stateDir,
        "agents",
        entry.name,
        "agent",
        resolveAgentDatabaseFileNameSync(path.join(stateDir, "agents", entry.name, "agent")),
      ),
    }));
}
