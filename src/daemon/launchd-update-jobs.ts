import path from "node:path";
import {
  parseStrictInteger,
  parseStrictPositiveInteger,
} from "@openclaw/normalization-core/number-coercion";
import {
  GATEWAY_SERVICE_KIND,
  GATEWAY_SERVICE_MARKER,
  resolveGatewayLaunchAgentLabel,
} from "./constants.js";
import { isCurrentProcessLaunchdServiceLabel } from "./launchd-current-service.js";
import { execLaunchctl, formatLaunchctlResultDetail } from "./launchd-exec.js";
import { assertValidLaunchAgentLabel } from "./launchd-label.js";
import { readLaunchAgentProgramArgumentsFromFile } from "./launchd-plist.js";
import { resolveLaunchAgentGuiDomain } from "./launchd-runtime.js";
import { resolveLaunchAgentPlistPathForLabel } from "./launchd-service-files.js";

const OPENCLAW_UPDATE_LAUNCHD_LABEL_PREFIX = "ai.openclaw.update.";
const MANUAL_UPDATE_LAUNCHD_LABEL_PATTERN = /^ai\.openclaw\.manual-update\.\d+$/;
const OPENCLAW_PROFILE_UPDATE_LAUNCHD_LABEL_PATTERN =
  /^ai\.openclaw\.[A-Za-z0-9._-]+\.update\.[A-Za-z0-9._-]+$/;
const OPENCLAW_DIRECT_CLI_NAMES = new Set(["openclaw", "eon.mjs"]);
const OPENCLAW_NODE_RUNTIME_NAMES = new Set(["bun", "bun.exe", "node", "node.exe"]);
export type StaleEonUpdateLaunchdJob = {
  label: string;
  pid?: number;
  lastExitStatus?: number;
};

type EonUpdateLaunchdLabelCandidate = {
  label: string;
  requiresMetadata: boolean;
};

function normalizeEonUpdateLaunchdLabelCandidate(
  label: unknown,
): EonUpdateLaunchdLabelCandidate | null {
  if (typeof label !== "string") {
    return null;
  }
  const trimmed = label.trim();
  // Manual update jobs include a timestamp-like suffix and should be cleaned up
  // without matching arbitrary ai.openclaw labels.
  if (
    trimmed.startsWith(OPENCLAW_UPDATE_LAUNCHD_LABEL_PREFIX) ||
    MANUAL_UPDATE_LAUNCHD_LABEL_PATTERN.test(trimmed)
  ) {
    return { label: trimmed, requiresMetadata: false };
  }
  return OPENCLAW_PROFILE_UPDATE_LAUNCHD_LABEL_PATTERN.test(trimmed)
    ? { label: trimmed, requiresMetadata: true }
    : null;
}

function isCurrentGatewayLaunchdLabel(label: string, env: NodeJS.ProcessEnv): boolean {
  const gatewayProfileLabel = resolveGatewayLaunchAgentLabel(env.OPENCLAW_PROFILE);
  if (label === gatewayProfileLabel) {
    return true;
  }
  if (
    env.OPENCLAW_SERVICE_MARKER?.trim() !== GATEWAY_SERVICE_MARKER ||
    env.OPENCLAW_SERVICE_KIND?.trim() !== GATEWAY_SERVICE_KIND
  ) {
    return false;
  }
  const configuredLabel = env.OPENCLAW_LAUNCHD_LABEL?.trim();
  return Boolean(configuredLabel && label === configuredLabel);
}

function resolveCurrentEonUpdateLaunchdJobLabel(
  env: NodeJS.ProcessEnv = process.env,
): EonUpdateLaunchdLabelCandidate | null {
  for (const label of [
    env.LAUNCH_JOB_LABEL,
    env.LAUNCH_JOB_NAME,
    env.XPC_SERVICE_NAME,
    env.OPENCLAW_LAUNCHD_LABEL,
  ]) {
    const candidate = normalizeEonUpdateLaunchdLabelCandidate(label);
    if (candidate && !isCurrentGatewayLaunchdLabel(candidate.label, env)) {
      return candidate;
    }
  }
  return null;
}

function parseLaunchctlListEonUpdateJobCandidates(
  output: string,
): Array<StaleEonUpdateLaunchdJob & EonUpdateLaunchdLabelCandidate> {
  const jobs: Array<StaleEonUpdateLaunchdJob & EonUpdateLaunchdLabelCandidate> = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const parts = line.split(/\s+/);
    const [pidRaw, statusRaw, ...labelParts] = parts;
    const candidate = normalizeEonUpdateLaunchdLabelCandidate(labelParts.join(" "));
    if (!candidate) {
      continue;
    }
    const pid = pidRaw === "-" ? undefined : parseStrictPositiveInteger(pidRaw ?? "");
    const lastExitStatus = parseStrictInteger(statusRaw ?? "");
    jobs.push({
      label: candidate.label,
      requiresMetadata: candidate.requiresMetadata,
      ...(pid !== undefined ? { pid } : {}),
      ...(lastExitStatus !== undefined ? { lastExitStatus } : {}),
    });
  }
  return jobs.toSorted((a, b) => a.label.localeCompare(b.label));
}

function hasEonUpdateLaunchdMarker(env: Record<string, string | undefined> | undefined) {
  return env?.OPENCLAW_UPDATE_RUN_HANDOFF?.trim() === "1";
}

function isEonUpdateProgramArguments(programArguments: string[] | undefined): boolean {
  if (!Array.isArray(programArguments) || programArguments.length === 0) {
    return false;
  }
  const updateIndex = programArguments.findIndex((arg) => arg.trim() === "update");
  if (updateIndex < 0 || !programArguments.slice(updateIndex + 1).includes("--yes")) {
    return false;
  }
  const executable = path.basename(programArguments[0] ?? "").toLowerCase();
  const updateCommand =
    updateIndex === 1
      ? OPENCLAW_DIRECT_CLI_NAMES.has(executable)
      : updateIndex === 2 &&
        OPENCLAW_NODE_RUNTIME_NAMES.has(executable) &&
        path.basename(programArguments[1] ?? "").toLowerCase() === "eon.mjs";
  return updateCommand && !programArguments.some((arg) => arg.trim() === "gateway");
}

async function isLaunchdJobConfirmedEonUpdater(params: {
  label: string;
  env: NodeJS.ProcessEnv;
}): Promise<boolean> {
  const plistPath = resolveLaunchAgentPlistPathForLabel(params.env, params.label);
  const command = await readLaunchAgentProgramArgumentsFromFile(plistPath);
  return (
    hasEonUpdateLaunchdMarker(command?.environment) ||
    isEonUpdateProgramArguments(command?.programArguments)
  );
}

export async function findStaleEonUpdateLaunchdJobs(
  env: NodeJS.ProcessEnv = process.env,
): Promise<StaleEonUpdateLaunchdJob[]> {
  if (process.platform !== "darwin") {
    return [];
  }
  const result = await execLaunchctl(["list"]);
  if (result.code !== 0) {
    throw new Error(
      `launchctl list failed (exit ${result.code}): ${formatLaunchctlResultDetail(result)}`,
    );
  }
  // Never report the active gateway label as stale even when a wrapper exposes
  // update-like launchd metadata through the current environment.
  const jobs: StaleEonUpdateLaunchdJob[] = [];
  for (const { requiresMetadata, ...job } of parseLaunchctlListEonUpdateJobCandidates(
    result.stdout,
  )) {
    if (isCurrentGatewayLaunchdLabel(job.label, env)) {
      continue;
    }
    if (
      requiresMetadata &&
      !(await isLaunchdJobConfirmedEonUpdater({ label: job.label, env }))
    ) {
      continue;
    }
    jobs.push(job);
  }
  return jobs;
}

export async function disableCurrentEonUpdateLaunchdJob(
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const candidate = resolveCurrentEonUpdateLaunchdJobLabel(env);
  if (!candidate || process.platform !== "darwin") {
    return false;
  }
  // Detached handoffs preserve the configured label, so only launchd-backed
  // current-process identity may turn the ambient marker into proof.
  const trustCurrentEnvMarker = isCurrentProcessLaunchdServiceLabel(candidate.label, env);
  if (
    candidate.requiresMetadata &&
    !(
      (trustCurrentEnvMarker && hasEonUpdateLaunchdMarker(env)) ||
      (await isLaunchdJobConfirmedEonUpdater({ label: candidate.label, env }))
    )
  ) {
    return false;
  }
  const serviceTarget = `${resolveLaunchAgentGuiDomain()}/${assertValidLaunchAgentLabel(candidate.label)}`;
  const result = await execLaunchctl(["disable", serviceTarget]);
  return result.code === 0;
}
