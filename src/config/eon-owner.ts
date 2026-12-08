/**
 * One config file that describes one person.
 *
 * EON is built for one owner: one identity, one memory, one operating loop. The config format it
 * inherited describes a fleet instead, with an `agents` roster, named `profiles`, several accounts
 * per channel and tenant-ish keys. Those shapes are still in the loader, so a config that describes
 * a product is accepted silently and the agent behaves as if the shape were normal.
 *
 * This module is the single place that says what a one-owner config looks like, reads a parsed
 * config (or a config file) and reports every shape that still describes more than one person. It
 * never throws and never mutates: the startup migration calls it once and puts the findings in its
 * warnings, so an install that still looks like a product says so out loud in the log instead of
 * being treated as normal.
 *
 * Deliberately dependency-free beyond node:fs: no zod, no config loader, no schema, so it can be
 * executed on its own with `node --experimental-strip-types` on a machine with no dependencies
 * installed. The reader is injectable for tests; the default reads the file with node:fs.
 */
import fs from "node:fs";

/** The `owner` block, as it appears in the config file. */
export type EonOwner = {
  /** The person this install serves. The only required field. */
  name: string;
  /** Verified handles, used to recognise messages that come from the owner. */
  phone?: string;
  email?: string;
  /** IANA zone, such as `Africa/Cairo`. */
  timezone?: string;
  /** The repository every self-change is committed and pushed to. */
  repository?: string;
  /** Memory file, relative to the state dir. Defaults to `memory/facts.jsonl`. */
  memoryFile?: string;
};

/** One shape in the config that describes more than one person. */
export type EonOwnerFinding = {
  /** Stable code, for tests and for grouping repeated findings. */
  code:
    | "no-owner"
    | "owner-name-missing"
    | "owner-not-an-object"
    | "fleet-agents"
    | "profiles"
    | "tenancy"
    | "second-account";
  /** One plain sentence naming the key and what to do about it. */
  message: string;
};

export type EonOwnerInspection = {
  /** The owner, when the config describes exactly one. */
  owner?: EonOwner;
  /** Everything that still describes a fleet, in the order a person would fix it. */
  findings: EonOwnerFinding[];
};

const FLEET_MIN_ENTRIES = 1;
const SECOND_ACCOUNT_MIN = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ownKeys(value: unknown): string[] {
  return isRecord(value) ? Object.keys(value) : [];
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readOwner(config: Record<string, unknown>, findings: EonOwnerFinding[]): EonOwner | undefined {
  const raw = config["owner"];
  if (raw === undefined) {
    findings.push({
      code: "no-owner",
      message:
        'the config has no "owner" block, so nothing in it names the person this install serves; ' +
        'add {"owner":{"name":"..."}} with his handles',
    });
    return undefined;
  }
  if (!isRecord(raw)) {
    findings.push({
      code: "owner-not-an-object",
      message: '"owner" must be an object with a "name", not a string or a list',
    });
    return undefined;
  }
  const name = nonEmptyString(raw["name"]);
  if (!name) {
    findings.push({
      code: "owner-name-missing",
      message: '"owner.name" is empty, so the agent still has no name for the person it serves',
    });
    return undefined;
  }
  return {
    name,
    phone: nonEmptyString(raw["phone"]),
    email: nonEmptyString(raw["email"]),
    timezone: nonEmptyString(raw["timezone"]),
    repository: nonEmptyString(raw["repository"]),
    memoryFile: nonEmptyString(raw["memoryFile"]),
  };
}

function readFleetShapes(config: Record<string, unknown>, findings: EonOwnerFinding[]): void {
  const agents = config["agents"];
  if (isRecord(agents)) {
    const entries = ownKeys(agents["entries"]);
    if (entries.length > FLEET_MIN_ENTRIES) {
      findings.push({
        code: "fleet-agents",
        message:
          `"agents.entries" declares ${entries.length} agents (${entries.slice(0, 5).join(", ")}); ` +
          "this install serves one person, so the roster should be a single default agent",
      });
    }
  }

  for (const key of ["profiles", "profile"]) {
    const keys = ownKeys(config[key]);
    if (keys.length > FLEET_MIN_ENTRIES) {
      findings.push({
        code: "profiles",
        message:
          `"${key}" declares ${keys.length} profiles; one person means one config file, ` +
          "and profiles are how several installs on one machine stay apart",
      });
    }
  }

  for (const key of ["tenants", "organizations", "orgs", "workspaces"]) {
    if (ownKeys(config[key]).length > 0) {
      findings.push({
        code: "tenancy",
        message: `"${key}" describes tenants; there is one owner and nothing to separate from anyone`,
      });
    }
  }

  const channels = config["channels"];
  if (isRecord(channels)) {
    for (const [channelId, channel] of Object.entries(channels)) {
      const accounts = ownKeys(isRecord(channel) ? channel["accounts"] : undefined);
      if (accounts.length > SECOND_ACCOUNT_MIN) {
        findings.push({
          code: "second-account",
          message:
            `"channels.${channelId}.accounts" holds ${accounts.length} accounts ` +
            `(${accounts.slice(0, 5).join(", ")}); allowed, but only one of them is his`,
        });
      }
    }
  }
}

/**
 * Read a parsed config and report what it says about how many people it serves.
 *
 * Findings are ordered the way a person would fix them: the missing owner first, then rosters, then
 * profiles and tenancy, then extra channel accounts. The owner is returned only when the block
 * names someone; findings do not stop the rest of the inspection.
 */
export function inspectEonOwner(config: unknown): EonOwnerInspection {
  if (!isRecord(config)) {
    return {
      findings: [
        { code: "no-owner", message: "the config is empty, so it does not name the person it serves" },
      ],
    };
  }
  const findings: EonOwnerFinding[] = [];
  const owner = readOwner(config, findings);
  readFleetShapes(config, findings);
  return owner ? { owner, findings } : { findings };
}

/**
 * Inspect a config file on disk. Never throws and never reports a parse failure as a finding: a
 * config the loader itself rejects is the loader's business, not this check's.
 */
export function inspectEonOwnerFile(
  file: string,
  readFile: (path: string) => string = (path) => fs.readFileSync(path, "utf8"),
): EonOwnerInspection {
  let text: string;
  try {
    text = readFile(file);
  } catch {
    return { findings: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { findings: [] };
  }
  return inspectEonOwner(parsed);
}

/**
 * The findings a startup pass should report: the shapes that still describe a fleet, without the
 * missing owner block.
 *
 * Every install that exists today has no owner block yet, so reporting that on every startup is
 * noise until the schema requires one. A roster, profiles, tenancy or a second account is different:
 * that is a config shaped like a product, and it is worth saying out loud once.
 */
export function formatFleetFindings(inspection: EonOwnerInspection): string[] {
  const fleet = inspection.findings.filter((finding) => finding.code !== "no-owner");
  return formatEonOwnerFindings({ owner: inspection.owner, findings: fleet });
}

/** The findings as log lines, prefixed so they are greppable in a log file. */
export function formatEonOwnerFindings(inspection: EonOwnerInspection): string[] {
  return inspection.findings.map((finding) => `config is not one owner's (${finding.code}): ${finding.message}`);
}
