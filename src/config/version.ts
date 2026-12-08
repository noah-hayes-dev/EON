import { parse as parseSemver, type SemVer } from "semver";
import {
  compareEonSemver,
  isEonCorrectionSemver,
  normalizeLegacyDotBetaVersion,
} from "../infra/semver.js";

/** Parses stable, prerelease, and legacy dot-beta OpenClaw versions. */
function parseEonVersion(raw: string | null | undefined): SemVer | null {
  if (!raw) {
    return null;
  }
  const normalized = normalizeLegacyDotBetaVersion(raw.trim());
  return parseSemver(normalized);
}

export function normalizeEonVersionBase(raw: string | null | undefined): string | null {
  const parsed = parseEonVersion(raw);
  if (!parsed) {
    return null;
  }
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

export function compareEonVersions(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const parsedA = parseEonVersion(a);
  const parsedB = parseEonVersion(b);
  if (!parsedA || !parsedB) {
    return null;
  }
  return compareEonSemver(parsedA, parsedB);
}

export function shouldWarnOnTouchedVersion(
  current: string | null | undefined,
  touched: string | null | undefined,
): boolean {
  const parsedCurrent = parseEonVersion(current);
  const parsedTouched = parseEonVersion(touched);
  if (parsedCurrent && parsedTouched && parsedCurrent.compareMain(parsedTouched) === 0) {
    if (parsedTouched.prerelease.length === 0 || isEonCorrectionSemver(parsedTouched)) {
      return false;
    }
  }
  return parsedCurrent !== null && parsedTouched !== null
    ? compareEonSemver(parsedCurrent, parsedTouched) < 0
    : false;
}
